// tailless-store: the content graph model and the only code allowed to write content files.
pub mod graph;
pub mod ops;
pub mod validate;

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

pub use graph::{Asset, Doc, Graph, Node};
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

pub fn revision_of(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest[..8].iter().map(|b| format!("{b:02x}")).collect()
}

// The canonical file text: two-space pretty JSON with a trailing newline.
pub fn to_canonical_json(graph: &Graph) -> String {
    let mut text = serde_json::to_string_pretty(graph).expect("graphs always serialize");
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
    let slug = slugify(title);
    let slug = if slug.is_empty() { "untitled".to_string() } else { slug };
    let mut name = slug.clone();
    let mut n = 2;
    while dir.join(format!("{name}.json")).exists() {
        name = format!("{slug}-{n}");
        n += 1;
    }
    let path = dir.join(format!("{name}.json"));
    let graph: Graph = serde_json::from_value(serde_json::json!({
        "doc": { "schema": graph::SCHEMA, "id": format!("{kind}-{name}"), "kind": kind, "slug": name, "title": title, "children": ["p-start"] },
        "nodes": { "p-start": { "id": "p-start", "type": "paragraph", "inline": [] } },
        "assets": {}
    }))
    .map_err(|source| StoreError::Parse { path: path.clone(), source })?;
    let errors = validate(&graph);
    if !errors.is_empty() {
        return Err(StoreError::Invalid(errors));
    }
    let text = to_canonical_json(&graph);
    let io = |source| StoreError::Io { path: path.clone(), source };
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(io)?;
    file.write_all(text.as_bytes()).map_err(io)?;
    file.sync_all().map_err(io)?;
    Ok((path.clone(), Loaded { graph, revision: revision_of(text.as_bytes()) }))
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
