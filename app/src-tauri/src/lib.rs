// Desktop shell for the editor. The commands here are thin: every read and write goes through tailless-store.
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use tailless_store::{DocumentSummary, Graph, ImportedMedia, Op};
use tauri::{http::Response, AppHandle, Emitter, Manager, State};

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
    tailless_store::list_documents(Path::new(&dir)).map_err(message)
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

#[tauri::command]
fn duplicate_document(path: String) -> Result<Created, String> {
    let (path, _) = tailless_store::duplicate_document(Path::new(&path)).map_err(message)?;
    Ok(Created { path: path.to_string_lossy().into_owned() })
}

#[tauri::command]
fn delete_document(path: String) -> Result<(), String> {
    tailless_store::delete_document(Path::new(&path)).map_err(message)
}

#[tauri::command]
fn import_media_file(dir: String, source: String) -> Result<ImportedMedia, String> {
    tailless_store::import_media_file(Path::new(&dir), Path::new(&source)).map_err(message)
}

#[tauri::command]
fn import_media_bytes(dir: String, name: String, bytes: Vec<u8>) -> Result<ImportedMedia, String> {
    tailless_store::import_media_bytes(Path::new(&dir), &name, &bytes).map_err(message)
}

fn mime_for(path: &Path) -> &'static str {
    match path.extension().and_then(|s| s.to_str()).map(|s| s.to_ascii_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mov") => "video/quicktime",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("ogg") => "audio/ogg",
        _ => "application/octet-stream",
    }
}

fn query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        let Some((k, v)) = pair.split_once('=') else { continue };
        if k == key {
            return Some(percent_decode(v));
        }
    }
    None
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Ok(hex) = u8::from_str_radix(&input[i + 1..i + 3], 16)
        {
            out.push(hex);
            i += 3;
            continue;
        }
        out.push(if bytes[i] == b'+' { b' ' } else { bytes[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct EditorConfig {
    content_dir: Option<String>,
    live_url: Option<String>,
}

fn parse_flat_toml(raw: &str) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    for raw_line in raw.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with('[') {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else { continue };
        let val = v.trim();
        let unquoted = if (val.starts_with('"') && val.ends_with('"')) || (val.starts_with('\'') && val.ends_with('\'')) {
            &val[1..val.len().saturating_sub(1)]
        } else {
            val
        };
        map.insert(k.trim().to_string(), unquoted.trim().to_string());
    }
    map
}

#[tauri::command]
fn read_editor_config() -> EditorConfig {
    let mut candidates = Vec::new();
    if let Ok(explicit) = std::env::var("TAILLESS_CONFIG") {
        candidates.push(PathBuf::from(explicit));
    }
    if let Ok(cwd) = std::env::current_dir() {
        let mut dir = Some(cwd.as_path());
        while let Some(cur) = dir {
            candidates.push(cur.join("tailless.local.toml"));
            dir = cur.parent();
        }
    }
    let manifest_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    candidates.push(manifest_root.join("tailless.local.toml"));
    for cfg in candidates {
        let Ok(raw) = std::fs::read_to_string(&cfg) else { continue };
        let parsed = parse_flat_toml(&raw);
        let base = cfg.parent().unwrap_or_else(|| Path::new("."));
        let content_dir = parsed.get("content_dir").filter(|s| !s.is_empty()).map(|s| {
            let p = Path::new(s);
            if p.is_absolute() { p.to_path_buf() } else { base.join(p) }
        });
        let content_dir = content_dir.map(|p| {
            std::fs::canonicalize(&p).unwrap_or(p).to_string_lossy().into_owned()
        });
        let live_url = parsed.get("live_url").filter(|s| !s.is_empty()).cloned();
        return EditorConfig { content_dir, live_url };
    }
    EditorConfig::default()
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("only http/https URLs can be opened".into());
    }
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(&url).status();
    #[cfg(target_os = "linux")]
    let status = std::process::Command::new("xdg-open").arg(&url).status();
    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("cmd").args(["/C", "start", "", &url]).status();
    let status = status.map_err(message)?;
    if status.success() { Ok(()) } else { Err("failed to open URL".into()) }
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
        .register_uri_scheme_protocol("tailless-media", |_ctx, request| {
            let query = request.uri().query().unwrap_or("");
            let response = (|| {
                let dir = query_param(query, "dir")?;
                let src = query_param(query, "src")?;
                let file = tailless_store::resolve_media_path(Path::new(&dir), &src)?;
                let bytes = std::fs::read(&file).ok()?;
                Response::builder().status(200).header("content-type", mime_for(&file)).body(bytes).ok()
            })();
            response.unwrap_or_else(|| Response::builder().status(404).body(Vec::new()).unwrap())
        })
        .setup(|app| {
            app.manage(WatchState::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_documents,
            read_document,
            apply_operations,
            create_document,
            rename_document,
            duplicate_document,
            delete_document,
            import_media_file,
            import_media_bytes,
            watch_document,
            read_editor_config,
            open_external_url
        ])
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

        let loaded = read_document(uscis.path.to_string_lossy().into_owned()).unwrap();
        let first = loaded.graph.doc.children[0].clone();
        let ops: Vec<Op> = serde_json::from_value(serde_json::json!([{ "op": "setInline", "node": first, "inline": [{ "text": "Changed" }] }])).unwrap();
        let saved = apply_operations(uscis.path.to_string_lossy().into_owned(), loaded.revision.clone(), ops.clone()).unwrap();
        assert_ne!(saved.revision, loaded.revision);
        assert_eq!(Graph::plain_text(&saved.graph.nodes[&first]), "Changed");
        // A write based on an old revision is refused, so the editor can retry against the latest one.
        let Err(stale) = apply_operations(uscis.path.to_string_lossy().into_owned(), loaded.revision, ops) else { panic!("a stale write was accepted") };
        assert!(stale.starts_with("conflict"), "{stale}");

        let created = create_document(dir.to_string_lossy().into_owned(), "Untitled".into(), "post".into()).unwrap();
        assert!(created.path.ends_with("untitled.json"));
        let renamed = rename_document(created.path, "Fresh notes".into()).unwrap();
        assert!(renamed.path.ends_with("fresh-notes.json"));
        let duplicated = duplicate_document(renamed.path).unwrap();
        assert!(duplicated.path.ends_with("fresh-notes-copy.json"));
        assert_eq!(list_documents(dir.to_string_lossy().into_owned()).unwrap().len(), 4);
        delete_document(duplicated.path).unwrap();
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
