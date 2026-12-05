// `tailless-cli`: read and change content graphs from the command line. Every change goes through tailless-store, the same write path the editor uses.
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::{Parser, Subcommand};
use serde_json::{json, Value};
use tailless_store::{apply_to_file, load, save, validate, Graph, Op, StoreError};

#[derive(Parser)]
#[command(name = "tailless-cli", version, about = "Read and change tailless content graphs")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// List content graph documents under a folder (including subfolders).
    List { dir: PathBuf },
    /// Check one or more documents against the format rules.
    Validate { files: Vec<PathBuf> },
    /// Print a document's node tree: ID, type and text.
    Outline { file: PathBuf },
    /// Print one node as JSON, with its descendants nested under "children".
    Show { file: PathBuf, node: String },
    /// Print {"revision", "graph"} as JSON, for tools that need both in one read.
    Read { file: PathBuf },
    /// Print the document's current revision.
    Revision { file: PathBuf },
    /// Apply a JSON list of operations (see docs/content-graph.md) from a file, or stdin with "-".
    Apply {
        file: PathBuf,
        /// Operations file, or "-" for stdin.
        ops: String,
        /// Revision the operations were written against. Defaults to the file's current revision.
        #[arg(long)]
        base: Option<String>,
    },
    /// Create a new document in a folder, named after its title, and print its path.
    New {
        dir: PathBuf,
        #[arg(long)]
        title: String,
        /// Document kind, such as "post" or "project".
        #[arg(long, default_value = "post")]
        kind: String,
    },
    /// Give a document a new slug: renames the file and updates the doc's slug and ID. Prints the new path.
    Rename {
        file: PathBuf,
        #[arg(long)]
        slug: String,
    },
    /// Duplicate a document in the same folder and print its new path.
    Duplicate { file: PathBuf },
    /// Delete a document file.
    Delete { file: PathBuf },
    /// Import an image or video into `<dir>/media/` (pass "-" to read bytes from stdin) and print asset metadata.
    ImportMedia {
        dir: PathBuf,
        source: String,
        #[arg(long)]
        name: Option<String>,
    },
    /// Rewrite documents in canonical formatting without changing their content.
    Format { files: Vec<PathBuf> },
}

fn main() -> ExitCode {
    match run(Cli::parse().command) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("error: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run(command: Command) -> Result<(), StoreError> {
    match command {
        Command::List { dir } => {
            let docs = tailless_store::list_documents(&dir)?;
            println!("{}", serde_json::to_string(&docs).expect("summaries serialize"));
        }
        Command::Validate { files } => {
            let mut failed = false;
            for file in &files {
                let errors = validate(&load(file)?.graph);
                if errors.is_empty() {
                    println!("ok      {}", file.display());
                } else {
                    failed = true;
                    println!("invalid {}", file.display());
                    for error in errors {
                        println!("  {error}");
                    }
                }
            }
            if failed {
                return Err(StoreError::Invalid(vec!["see above".into()]));
            }
        }
        Command::Outline { file } => {
            let loaded = load(&file)?;
            let graph = &loaded.graph;
            println!("{}  ({}, revision {})", graph.doc.title, graph.doc.id, loaded.revision);
            fn print(graph: &Graph, id: &str, depth: usize) {
                let Some(node) = graph.nodes.get(id) else { return };
                let text: String = Graph::plain_text(node).chars().take(60).collect();
                println!("{}{}  [{}]  {}", "  ".repeat(depth), node.id, node.kind, text);
                for child in node.children.iter().flatten() {
                    print(graph, child, depth + 1);
                }
            }
            for id in &graph.doc.children {
                print(graph, id, 1);
            }
        }
        Command::Show { file, node } => {
            let graph = load(&file)?.graph;
            fn nested(graph: &Graph, id: &str) -> Value {
                let node = &graph.nodes[id];
                let mut value = serde_json::to_value(node).expect("nodes serialize");
                if let Some(children) = &node.children {
                    value["children"] = Value::Array(children.iter().map(|c| nested(graph, c)).collect());
                }
                value
            }
            if !graph.nodes.contains_key(&node) {
                return Err(StoreError::Op { index: 0, message: format!("no node {node:?}") });
            }
            println!("{}", serde_json::to_string_pretty(&nested(&graph, &node)).unwrap());
        }
        Command::Read { file } => {
            let loaded = load(&file)?;
            println!("{}", json!({ "revision": loaded.revision, "graph": loaded.graph }));
        }
        Command::Revision { file } => println!("{}", tailless_store::current_revision(&file)?),
        Command::Apply { file, ops, base } => {
            let text = read_ops(&ops)?;
            let ops: Vec<Op> = serde_json::from_str(&text)
                .map_err(|source| StoreError::Parse { path: PathBuf::from(if ops == "-" { "<stdin>" } else { ops.as_str() }), source })?;
            let base = match base {
                Some(base) => base,
                None => tailless_store::current_revision(&file)?,
            };
            let saved = apply_to_file(&file, &base, &ops)?;
            println!("{}", json!({ "applied": ops.len(), "revision": saved.revision }));
        }
        Command::New { dir, title, kind } => {
            let (path, loaded) = tailless_store::create(&dir, &kind, &title)?;
            println!("{}", json!({ "path": path, "revision": loaded.revision }));
        }
        Command::Rename { file, slug } => {
            let (path, loaded) = tailless_store::rename(&file, &slug)?;
            println!("{}", json!({ "path": path, "revision": loaded.revision }));
        }
        Command::Duplicate { file } => {
            let (path, loaded) = tailless_store::duplicate_document(&file)?;
            println!("{}", json!({ "path": path, "revision": loaded.revision }));
        }
        Command::Delete { file } => {
            tailless_store::delete_document(&file)?;
            println!("{}", json!({ "deleted": file }));
        }
        Command::ImportMedia { dir, source, name } => {
            let imported = if source == "-" {
                let mut bytes = Vec::new();
                std::io::stdin()
                    .read_to_end(&mut bytes)
                    .map_err(|e| StoreError::Io { path: PathBuf::from("<stdin>"), source: e })?;
                tailless_store::import_media_bytes(&dir, name.as_deref().unwrap_or("upload.bin"), &bytes)?
            } else {
                tailless_store::import_media_file(&dir, Path::new(&source))?
            };
            println!("{}", serde_json::to_string(&imported).expect("imported media serializes"));
        }
        Command::Format { files } => {
            for file in &files {
                let loaded = load(file)?;
                save(file, &loaded.graph, &loaded.revision)?;
                println!("formatted {}", file.display());
            }
        }
    }
    Ok(())
}

fn read_ops(source: &str) -> Result<String, StoreError> {
    if source == "-" {
        let mut text = String::new();
        std::io::stdin()
            .read_to_string(&mut text)
            .map_err(|source| StoreError::Io { path: PathBuf::from("<stdin>"), source })?;
        Ok(text)
    } else {
        std::fs::read_to_string(source).map_err(|e| StoreError::Io { path: Path::new(source).to_path_buf(), source: e })
    }
}
