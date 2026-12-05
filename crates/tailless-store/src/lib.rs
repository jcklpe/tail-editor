// tailless-store: the content graph model and the only code allowed to write content files.
pub mod graph;
pub mod media;
pub mod ops;
pub mod validate;

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

pub use graph::{Asset, Doc, Graph, Node};
pub use media::{import_media_bytes, import_media_file, media_kind, probe_dimensions, resolve_media_path, ImportedMedia};
pub use ops::{apply, Op};
pub use validate::validate;

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("{path}: {source}")]
    Io { path: PathBuf, source: std::io::Error },
    #[error("{path}: not a content graph: {source}")]
    Parse { path: PathBuf, source: serde_json::Error },
    #[error("invalid graph:\n  {}", .0.join("\n  "))]
    Invalid(Vec<String>),
    #[error("operation {index}: {message}")]
    Op { index: usize, message: String },
    #[error("conflict: the file changed (expected revision {expected}, found {actual}); reload and retry")]
    Conflict { expected: String, actual: String },
}

// A loaded document and the revision of the bytes it came from.
#[derive(Clone, Debug)]
pub struct Loaded {
    pub graph: Graph,
    pub revision: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct DocumentSummary {
    pub path: PathBuf,
    pub title: String,
    pub kind: String,
    pub slug: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub excerpt: Option<String>,
}

// Recursively lists content-graph JSON files under `dir`, skipping hidden folders, `media/`, `node_modules/`, and `target/`.
pub fn list_documents(dir: &Path) -> Result<Vec<DocumentSummary>, StoreError> {
    let mut paths = Vec::new();
    collect_json_files(dir, &mut paths)?;
    paths.sort();
    Ok(paths
        .into_iter()
        .filter_map(|path| {
            let loaded = load(&path).ok()?;
            if loaded.graph.doc.schema != graph::SCHEMA {
                return None;
            }
            let doc = loaded.graph.doc;
            Some(DocumentSummary {
                path,
                title: doc.title,
                kind: doc.kind,
                slug: doc.slug,
                date: doc.meta.get("date").and_then(|v| v.as_str()).map(ToString::to_string),
                excerpt: doc.meta.get("excerpt").and_then(|v| v.as_str()).map(ToString::to_string),
            })
        })
        .collect())
}

fn collect_json_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), StoreError> {
    let entries = fs::read_dir(dir).map_err(|source| StoreError::Io { path: dir.to_path_buf(), source })?;
    for entry in entries {
        let entry = entry.map_err(|source| StoreError::Io { path: dir.to_path_buf(), source })?;
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if path.is_dir() {
            if name.starts_with('.') || matches!(name.as_ref(), "media" | "node_modules" | "target") {
                continue;
            }
            collect_json_files(&path, out)?;
        } else if path.extension().is_some_and(|ext| ext == "json") {
            out.push(path);
        }
    }
    Ok(())
}

pub fn delete_document(path: &Path) -> Result<(), StoreError> {
    fs::remove_file(path).map_err(|source| StoreError::Io { path: path.to_path_buf(), source })
}

pub fn duplicate_document(path: &Path) -> Result<(PathBuf, Loaded), StoreError> {
    let mut loaded = load(path)?;
    let dir = path.parent().unwrap_or(Path::new("."));
    let base_slug = if loaded.graph.doc.slug.is_empty() {
        slugify(&loaded.graph.doc.title)
    } else {
        loaded.graph.doc.slug.clone()
    };
    let candidate_slug = format!("{base_slug}-copy");
    let name = free_name(dir, &candidate_slug, None);
    let target = dir.join(format!("{name}.json"));
    loaded.graph.doc.slug = name.clone();
    loaded.graph.doc.id = format!("{}-{name}", loaded.graph.doc.kind);
    if !loaded.graph.doc.title.is_empty() {
        loaded.graph.doc.title = format!("{} (copy)", loaded.graph.doc.title);
    }
    let saved = write_new(&target, loaded.graph)?;
    Ok((target, saved))
}

pub fn revision_of(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest[..8].iter().map(|b| format!("{b:02x}")).collect()
}

// The canonical file text: two-space pretty JSON with a trailing newline, with `nodes` in reading order so delete-then-undo stays byte-identical.
pub fn to_canonical_json(graph: &Graph) -> String {
    let mut ordered = graph.clone();
    let mut nodes = indexmap::IndexMap::with_capacity(graph.nodes.len());
    let mut stack: Vec<&str> = graph.doc.children.iter().rev().map(String::as_str).collect();
    while let Some(id) = stack.pop() {
        if nodes.contains_key(id) {
            continue;
        }
        if let Some(node) = graph.nodes.get(id) {
            nodes.insert(id.to_string(), node.clone());
            if let Some(children) = &node.children {
                for child in children.iter().rev() {
                    stack.push(child.as_str());
                }
            }
        }
    }
    for (id, node) in &graph.nodes {
        nodes.entry(id.clone()).or_insert_with(|| node.clone());
    }
    ordered.nodes = nodes;
    let mut text = serde_json::to_string_pretty(&ordered).expect("graphs always serialize");
    text.push('\n');
    text
}

fn read(path: &Path) -> Result<Vec<u8>, StoreError> {
    fs::read(path).map_err(|source| StoreError::Io { path: path.to_path_buf(), source })
}

pub fn load(path: &Path) -> Result<Loaded, StoreError> {
    let bytes = read(path)?;
    let graph: Graph = serde_json::from_slice(&bytes).map_err(|source| StoreError::Parse { path: path.to_path_buf(), source })?;
    Ok(Loaded { graph, revision: revision_of(&bytes) })
}

pub fn current_revision(path: &Path) -> Result<String, StoreError> {
    Ok(revision_of(&read(path)?))
}

// Validates and writes a graph, refusing if the file is no longer at `base_revision`. Returns the new revision.
pub fn save(path: &Path, graph: &Graph, base_revision: &str) -> Result<String, StoreError> {
    let errors = validate(graph);
    if !errors.is_empty() {
        return Err(StoreError::Invalid(errors));
    }
    let actual = current_revision(path)?;
    if actual != base_revision {
        return Err(StoreError::Conflict { expected: base_revision.to_string(), actual });
    }
    let text = to_canonical_json(graph);
    let io = |source| StoreError::Io { path: path.to_path_buf(), source };
    // Write beside the target and rename, so readers never see a half-written file.
    let tmp = path.with_extension(format!("json.{}.tmp", std::process::id()));
    let mut file = fs::File::create(&tmp).map_err(io)?;
    file.write_all(text.as_bytes()).map_err(io)?;
    file.sync_all().map_err(io)?;
    fs::rename(&tmp, path).map_err(io)?;
    Ok(revision_of(text.as_bytes()))
}

// Creates a new document file in `dir`, named after the title, holding one empty paragraph to start typing in. Never overwrites: a taken name gets a numeric suffix.
pub fn create(dir: &Path, kind: &str, title: &str) -> Result<(PathBuf, Loaded), StoreError> {
    let name = free_name(dir, &slugify(title), None);
    let path = dir.join(format!("{name}.json"));
    let graph: Graph = serde_json::from_value(serde_json::json!({
        "doc": { "schema": graph::SCHEMA, "id": format!("{kind}-{name}"), "kind": kind, "slug": name, "title": title, "children": ["p-start"] },
        "nodes": { "p-start": { "id": "p-start", "type": "paragraph", "inline": [] } },
        "assets": {}
    }))
    .map_err(|source| StoreError::Parse { path: path.clone(), source })?;
    let loaded = write_new(&path, graph)?;
    Ok((path, loaded))
}

// Gives a document a new slug: the file is renamed to match, and the doc's `slug` and `id` (kind plus slug) follow. Meant for new documents, before anything refers to them by ID. Never overwrites another file; a taken name gets a numeric suffix.
pub fn rename(path: &Path, slug: &str) -> Result<(PathBuf, Loaded), StoreError> {
    let loaded = load(path)?;
    let dir = path.parent().unwrap_or(Path::new("."));
    let name = free_name(dir, &slugify(slug), Some(path));
    let target = dir.join(format!("{name}.json"));
    let mut graph = loaded.graph;
    graph.doc.id = format!("{}-{name}", graph.doc.kind);
    graph.doc.slug = name;
    if target == path {
        let revision = save(path, &graph, &loaded.revision)?;
        return Ok((target, Loaded { graph, revision }));
    }
    let saved = write_new(&target, graph)?;
    fs::remove_file(path).map_err(|source| StoreError::Io { path: path.to_path_buf(), source })?;
    Ok((target, saved))
}

// The first of `slug`, `slug-2`, `slug-3`… with no file in `dir`, other than `own` (the document being renamed).
fn free_name(dir: &Path, slug: &str, own: Option<&Path>) -> String {
    let slug = if slug.is_empty() { "untitled" } else { slug };
    let mut name = slug.to_string();
    let mut n = 2;
    loop {
        let candidate = dir.join(format!("{name}.json"));
        if !candidate.exists() || own.is_some_and(|own| own == candidate) {
            return name;
        }
        name = format!("{slug}-{n}");
        n += 1;
    }
}

// Validates and writes a graph to a file that must not exist yet.
fn write_new(path: &Path, graph: Graph) -> Result<Loaded, StoreError> {
    let errors = validate(&graph);
    if !errors.is_empty() {
        return Err(StoreError::Invalid(errors));
    }
    let text = to_canonical_json(&graph);
    let io = |source| StoreError::Io { path: path.to_path_buf(), source };
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(path).map_err(io)?;
    file.write_all(text.as_bytes()).map_err(io)?;
    file.sync_all().map_err(io)?;
    Ok(Loaded { graph, revision: revision_of(text.as_bytes()) })
}

// Lowercase words joined by hyphens, for file names and slugs.
pub fn slugify(text: &str) -> String {
    let mut out = String::new();
    for c in text.to_lowercase().chars() {
        if c.is_alphanumeric() {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    out.trim_end_matches('-').chars().take(60).collect::<String>().trim_end_matches('-').to_string()
}

// Loads, applies operations, and saves in one step. The base revision guards against edits made since the caller last read the file.
pub fn apply_to_file(path: &Path, base_revision: &str, ops: &[Op]) -> Result<Loaded, StoreError> {
    let loaded = load(path)?;
    if loaded.revision != base_revision {
        return Err(StoreError::Conflict { expected: base_revision.to_string(), actual: loaded.revision });
    }
    let graph = apply(&loaded.graph, ops)?;
    let revision = save(path, &graph, base_revision)?;
    Ok(Loaded { graph, revision })
}
