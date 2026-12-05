// Desktop shell for the editor. The commands here are thin: every read and write goes through tailless-store.
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use tailless_store::{Graph, Op};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Serialize)]
struct DocumentSummary {
    path: String,
    title: String,
    kind: String,
    slug: String,
}

#[derive(Serialize)]
struct Loaded {
    graph: Graph,
    revision: String,
}

#[derive(Clone, Serialize)]
struct DocumentChanged {
    path: String,
    revision: String,
}

#[derive(Default)]
struct WatchState(Mutex<Option<notify::RecommendedWatcher>>);

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[tauri::command]
fn list_documents(dir: String) -> Result<Vec<DocumentSummary>, String> {
    let mut paths: Vec<PathBuf> = std::fs::read_dir(&dir)
        .map_err(message)?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
        .collect();
    paths.sort();
    Ok(paths
        .into_iter()
        .filter_map(|path| {
            let graph = tailless_store::load(&path).ok()?.graph;
            Some(DocumentSummary {
                path: path.to_string_lossy().into_owned(),
                title: graph.doc.title,
                kind: graph.doc.kind,
                slug: graph.doc.slug,
            })
        })
        .collect())
}

#[tauri::command]
fn read_document(path: String) -> Result<Loaded, String> {
    let loaded = tailless_store::load(Path::new(&path)).map_err(message)?;
    Ok(Loaded { graph: loaded.graph, revision: loaded.revision })
}

#[tauri::command]
fn apply_operations(path: String, base: String, ops: Vec<Op>) -> Result<Loaded, String> {
    let saved = tailless_store::apply_to_file(Path::new(&path), &base, &ops).map_err(message)?;
    Ok(Loaded { graph: saved.graph, revision: saved.revision })
}

#[derive(Serialize)]
struct Created {
    path: String,
}

#[tauri::command]
fn create_document(dir: String, title: String, kind: String) -> Result<Created, String> {
    let (path, _) = tailless_store::create(Path::new(&dir), &kind, &title).map_err(message)?;
    Ok(Created { path: path.to_string_lossy().into_owned() })
}

#[tauri::command]
fn rename_document(path: String, slug: String) -> Result<Created, String> {
    let (path, _) = tailless_store::rename(Path::new(&path), &slug).map_err(message)?;
    Ok(Created { path: path.to_string_lossy().into_owned() })
}

// Watches the open document's folder and emits `document-changed` with the new revision.
#[tauri::command]
fn watch_document(app: AppHandle, state: State<'_, WatchState>, path: String) -> Result<(), String> {
    let changed = path.clone();
    let watcher = watch_file(PathBuf::from(&path), move |revision| {
        let _ = app.emit("document-changed", DocumentChanged { path: changed.clone(), revision });
    })?;
    *state.0.lock().map_err(message)? = Some(watcher);
    Ok(())
}

// Calls `on_change` with the new revision whenever the file's content changes. It watches the folder, because saves replace the file by rename and a watch on the file itself would end with the first save.
fn watch_file(target: PathBuf, on_change: impl Fn(String) + Send + 'static) -> Result<notify::RecommendedWatcher, String> {
    let dir = target.parent().ok_or("document has no folder")?.to_path_buf();
    let name = target.file_name().ok_or("document has no file name")?.to_os_string();
    let mut last = tailless_store::current_revision(&target).unwrap_or_default();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let Ok(event) = event else { return };
        if !event.paths.iter().any(|p| p.file_name() == Some(name.as_os_str())) {
            return;
        }
        let Ok(revision) = tailless_store::current_revision(&target) else { return };
        if revision != last {
            last = revision.clone();
            on_change(revision);
        }
    })
    .map_err(message)?;
    watcher.watch(&dir, RecursiveMode::NonRecursive).map_err(message)?;
    Ok(watcher)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(WatchState::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![list_documents, read_document, apply_operations, create_document, rename_document, watch_document])
        .run(tauri::generate_context!())
        .expect("error while running tailless");
}

// The commands are plain functions under the Tauri attribute, so they are tested here directly against copies of the fixtures. What the webview does with them is checked in the running app.
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tailless-desktop-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures");
        for file in ["design-system-operations-at-uscis.json", "building-enzo-ff87e5fd67f1.json"] {
            std::fs::copy(fixtures.join(file), dir.join(file)).unwrap();
        }
        dir
    }

    #[test]
    fn lists_reads_applies_and_creates() {
        let dir = folder("commands");
        let docs = list_documents(dir.to_string_lossy().into_owned()).unwrap();
        assert_eq!(docs.len(), 2);
        let uscis = docs.iter().find(|d| d.slug.contains("uscis")).unwrap();
        assert_eq!(uscis.title, "Design System Operations at USCIS");

        let loaded = read_document(uscis.path.clone()).unwrap();
        let first = loaded.graph.doc.children[0].clone();
        let ops: Vec<Op> = serde_json::from_value(serde_json::json!([{ "op": "setInline", "node": first, "inline": [{ "text": "Changed" }] }])).unwrap();
        let saved = apply_operations(uscis.path.clone(), loaded.revision.clone(), ops.clone()).unwrap();
        assert_ne!(saved.revision, loaded.revision);
        assert_eq!(Graph::plain_text(&saved.graph.nodes[&first]), "Changed");
        // A write based on an old revision is refused, so the editor can retry against the latest one.
        let Err(stale) = apply_operations(uscis.path.clone(), loaded.revision, ops) else { panic!("a stale write was accepted") };
        assert!(stale.starts_with("conflict"), "{stale}");

        let created = create_document(dir.to_string_lossy().into_owned(), "Untitled".into(), "post".into()).unwrap();
        assert!(created.path.ends_with("untitled.json"));
        let renamed = rename_document(created.path, "Fresh notes".into()).unwrap();
        assert!(renamed.path.ends_with("fresh-notes.json"));
        assert_eq!(list_documents(dir.to_string_lossy().into_owned()).unwrap().len(), 3);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reports_changes_made_by_others() {
        let dir = folder("watch");
        let file = dir.join("design-system-operations-at-uscis.json");
        let (sender, changes) = mpsc::channel();
        let _watcher = watch_file(file.clone(), move |revision| sender.send(revision).unwrap()).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        let loaded = tailless_store::load(&file).unwrap();
        let first = loaded.graph.doc.children[0].clone();
        let ops: Vec<Op> = serde_json::from_value(serde_json::json!([{ "op": "setInline", "node": first, "inline": [{ "text": "From an agent" }] }])).unwrap();
        let saved = tailless_store::apply_to_file(&file, &loaded.revision, &ops).unwrap();
        let reported = changes.recv_timeout(Duration::from_secs(5)).expect("no change reported");
        assert_eq!(reported, saved.revision);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
