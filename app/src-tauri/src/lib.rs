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

// Watches the open document's folder (saves replace the file by rename, so the file itself cannot be watched) and emits `document-changed` with the new revision.
#[tauri::command]
fn watch_document(app: AppHandle, state: State<'_, WatchState>, path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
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
            let _ = app.emit("document-changed", DocumentChanged { path: path.clone(), revision });
        }
    })
    .map_err(message)?;
    watcher.watch(&dir, RecursiveMode::NonRecursive).map_err(message)?;
    *state.0.lock().map_err(message)? = Some(watcher);
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(WatchState::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![list_documents, read_document, apply_operations, create_document, watch_document])
        .run(tauri::generate_context!())
        .expect("error while running tailless");
}
