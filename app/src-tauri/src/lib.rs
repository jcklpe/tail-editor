// Desktop shell for the editor. The commands here are thin: every read and write goes through tailless-store.
use std::io::{BufRead, BufReader};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use tailless_store::{DocumentSummary, Graph, ImportedMedia, Op};
use tauri::{http::Response, AppHandle, Emitter, Manager, RunEvent, State};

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

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct EditorConfig {
    content_dir: Option<String>,
    frontend_dir: Option<String>,
    site_theme_dir: Option<String>,
    frontend_cmd: Option<String>,
    live_url: Option<String>,
    server_url: Option<String>,
    editor_theme: Option<String>,
    appearance: Option<String>,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct SiteThemePayload {
    dir: Option<String>,
    content_types: Vec<serde_json::Value>,
    blocks: Vec<serde_json::Value>,
    templates: Vec<serde_json::Value>,
}

fn is_site_theme_dir(path: &Path) -> bool {
    path.is_dir() && (path.join("content-types").is_dir() || path.join("blocks").is_dir() || path.join("templates").is_dir())
}

fn resolve_site_theme_dir(explicit: Option<&str>, content_dir: Option<&str>, cfg: &EditorConfig) -> Option<String> {
    let base = active_config_path().parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."));
    if let Some(dir) = explicit.and_then(|s| resolve_dir_entry(&base, s))
        && is_site_theme_dir(Path::new(&dir))
    {
        return Some(dir);
    }
    if let Some(dir) = cfg.site_theme_dir.as_deref()
        && is_site_theme_dir(Path::new(dir))
    {
        return Some(dir.to_string());
    }
    for seed in [content_dir, cfg.content_dir.as_deref(), cfg.frontend_dir.as_deref()].into_iter().flatten() {
        let seed_path = Path::new(seed);
        let Some(parent) = seed_path.parent() else { continue };
        let preferred = parent.join("my-website-tailless-site-theme");
        if is_site_theme_dir(&preferred) {
            return Some(std::fs::canonicalize(&preferred).unwrap_or(preferred).to_string_lossy().into_owned());
        }
        let Ok(entries) = std::fs::read_dir(parent) else { continue };
        let mut matches: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|entry| entry.path()))
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.ends_with("-site-theme") || n == "site-theme")
                    .unwrap_or(false)
                    && is_site_theme_dir(p)
            })
            .collect();
        matches.sort();
        if let Some(first) = matches.into_iter().next() {
            return Some(std::fs::canonicalize(&first).unwrap_or(first).to_string_lossy().into_owned());
        }
    }
    None
}

fn read_json_dir(dir: &Path) -> Vec<serde_json::Value> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut files: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|entry| entry.path()))
        .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("json"))
        .collect();
    files.sort();
    files
        .into_iter()
        .filter_map(|file| std::fs::read_to_string(file).ok().and_then(|raw| serde_json::from_str(&raw).ok()))
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FrontendStatus {
    reachable: bool,
    managed_running: bool,
    pid: Option<u32>,
    dir: Option<String>,
    command: Option<String>,
    live_url: Option<String>,
    server_url: Option<String>,
    logs: Vec<String>,
}

struct ManagedFrontend {
    child: Child,
    dir: String,
    command: String,
    logs: Arc<Mutex<Vec<String>>>,
}

#[derive(Default)]
struct FrontendState(Mutex<Option<ManagedFrontend>>);

fn config_candidates() -> Vec<PathBuf> {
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
    candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tailless.local.toml"));
    candidates
}

fn active_config_path() -> PathBuf {
    for cfg in config_candidates() {
        if cfg.exists() {
            return cfg;
        }
    }
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tailless.local.toml")
}

fn resolve_dir_entry(base: &Path, raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = Path::new(trimmed);
    let joined = if path.is_absolute() { path.to_path_buf() } else { base.join(path) };
    Some(std::fs::canonicalize(&joined).unwrap_or(joined).to_string_lossy().into_owned())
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

fn read_frontend_toml(frontend_dir: Option<&str>) -> (Option<String>, Option<String>) {
    let Some(dir) = frontend_dir else { return (None, None) };
    let toml_path = Path::new(dir).join("content.toml");
    let Ok(raw) = std::fs::read_to_string(toml_path) else { return (None, None) };
    let parsed = parse_flat_toml(&raw);
    let preview_url = parsed.get("preview_url").filter(|s| !s.is_empty()).cloned();
    let listen_url = parsed
        .get("preview_listen_url")
        .or_else(|| parsed.get("server_url"))
        .filter(|s| !s.is_empty())
        .cloned();
    (preview_url, listen_url)
}

fn write_frontend_toml(frontend_dir: Option<&str>, preview_url: Option<&str>, listen_url: Option<&str>) {
    let Some(dir) = frontend_dir else { return };
    let toml_path = Path::new(dir).join("content.toml");
    let Ok(raw) = std::fs::read_to_string(&toml_path) else { return };
    let mut kept = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        let is_preview_key = trimmed
            .split_once('=')
            .map(|(k, _)| matches!(k.trim(), "preview_url" | "preview_listen_url" | "server_url"))
            .unwrap_or(false)
            && !trimmed.starts_with('#');
        if !is_preview_key {
            kept.push(line.to_string());
        }
    }
    while matches!(kept.last(), Some(last) if last.is_empty()) {
        kept.pop();
    }
    if let Some(url) = preview_url.filter(|s| !s.trim().is_empty()) {
        let escaped = url.trim().replace('\\', "\\\\").replace('"', "\\\"");
        kept.push(format!("preview_url = \"{escaped}\""));
    }
    if let Some(url) = listen_url.filter(|s| !s.trim().is_empty()) {
        let escaped = url.trim().replace('\\', "\\\\").replace('"', "\\\"");
        kept.push(format!("preview_listen_url = \"{escaped}\""));
    }
    let _ = std::fs::write(&toml_path, format!("{}\n", kept.join("\n")));
}

#[tauri::command]
fn read_editor_config() -> EditorConfig {
    for cfg in config_candidates() {
        let Ok(raw) = std::fs::read_to_string(&cfg) else { continue };
        let parsed = parse_flat_toml(&raw);
        let base = cfg.parent().unwrap_or_else(|| Path::new("."));
        let content_dir = parsed.get("content_dir").and_then(|s| resolve_dir_entry(base, s));
        let frontend_dir = parsed.get("frontend_dir").and_then(|s| resolve_dir_entry(base, s));
        let (preview_url, listen_url) = read_frontend_toml(frontend_dir.as_deref());
        let mut config = EditorConfig {
            content_dir,
            frontend_dir,
            site_theme_dir: parsed.get("site_theme_dir").and_then(|s| resolve_dir_entry(base, s)),
            frontend_cmd: parsed.get("frontend_cmd").filter(|s| !s.is_empty()).cloned(),
            live_url: preview_url.or_else(|| parsed.get("live_url").filter(|s| !s.is_empty()).cloned()),
            server_url: listen_url.or_else(|| parsed.get("server_url").filter(|s| !s.is_empty()).cloned()),
            editor_theme: parsed.get("editor_theme").filter(|s| !s.is_empty()).cloned(),
            appearance: parsed.get("appearance").filter(|s| !s.is_empty()).cloned(),
        };
        if config.site_theme_dir.is_none() {
            config.site_theme_dir = resolve_site_theme_dir(None, config.content_dir.as_deref(), &config);
        }
        return config;
    }
    EditorConfig::default()
}

#[tauri::command]
fn save_editor_config(config: EditorConfig) -> Result<EditorConfig, String> {
    let cfg_path = active_config_path();
    let base = cfg_path.parent().unwrap_or_else(|| Path::new("."));
    let existing = read_editor_config();
    let content_dir = config.content_dir.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).or(existing.content_dir);
    let frontend_dir = config.frontend_dir.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).or(existing.frontend_dir);
    let site_theme_dir = config.site_theme_dir.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).or(existing.site_theme_dir);
    let frontend_cmd = config.frontend_cmd.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).or(existing.frontend_cmd);
    let live_url = config.live_url.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).or(existing.live_url);
    let server_url = config.server_url.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).or(existing.server_url);
    let editor_theme = config.editor_theme.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).or(existing.editor_theme);
    let appearance = config.appearance.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).or(existing.appearance);
    let resolved_frontend = frontend_dir.as_deref().and_then(|s| resolve_dir_entry(base, s));
    write_frontend_toml(resolved_frontend.as_deref(), live_url.as_deref(), server_url.as_deref());
    let mut lines = vec!["# Local editor overrides (gitignored).".to_string()];
    for (key, value) in [
        ("content_dir", content_dir.as_deref()),
        ("frontend_dir", frontend_dir.as_deref()),
        ("site_theme_dir", site_theme_dir.as_deref()),
        ("frontend_cmd", frontend_cmd.as_deref()),
        ("live_url", live_url.as_deref()),
        ("server_url", server_url.as_deref()),
        ("editor_theme", editor_theme.as_deref()),
        ("appearance", appearance.as_deref()),
    ] {
        if let Some(val) = value {
            let escaped = val.replace('\\', "\\\\").replace('"', "\\\"");
            lines.push(format!("{key} = \"{escaped}\""));
        }
    }
    if let Some(parent) = cfg_path.parent() {
        std::fs::create_dir_all(parent).map_err(message)?;
    }
    std::fs::write(&cfg_path, format!("{}\n", lines.join("\n"))).map_err(message)?;
    Ok(read_editor_config())
}

#[tauri::command]
fn load_site_theme(dir: Option<String>, content_dir: Option<String>) -> SiteThemePayload {
    let cfg = read_editor_config();
    let Some(resolved) = resolve_site_theme_dir(dir.as_deref(), content_dir.as_deref(), &cfg) else {
        return SiteThemePayload::default();
    };
    let root = Path::new(&resolved);
    SiteThemePayload {
        dir: Some(resolved.clone()),
        content_types: read_json_dir(&root.join("content-types")),
        blocks: read_json_dir(&root.join("blocks")),
        templates: read_json_dir(&root.join("templates")),
    }
}

#[tauri::command]
fn save_block_contract(dir: Option<String>, content_dir: Option<String>, contract: serde_json::Value) -> Result<SiteThemePayload, String> {
    let cfg = read_editor_config();
    let resolved = resolve_site_theme_dir(dir.as_deref(), content_dir.as_deref(), &cfg)
        .or_else(|| dir.filter(|s| !s.trim().is_empty()))
        .ok_or("Site theme folder is not configured")?;
    let raw_name = contract
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Block contract name is required")?;
    let safe_name: String = raw_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c.to_ascii_lowercase() } else { '-' })
        .collect::<String>()
        .trim_matches('-')
        .to_string();
    if safe_name.is_empty() {
        return Err("Block contract name is invalid".into());
    }
    let blocks_dir = Path::new(&resolved).join("blocks");
    std::fs::create_dir_all(&blocks_dir).map_err(message)?;
    let mut normalized = contract;
    if let Some(obj) = normalized.as_object_mut() {
        obj.insert("schema".into(), serde_json::json!("site-theme/0.1"));
        obj.insert("type".into(), serde_json::json!("block"));
        obj.insert("name".into(), serde_json::json!(safe_name));
    }
    let out_path = blocks_dir.join(format!("{safe_name}.json"));
    let body = serde_json::to_string_pretty(&normalized).map_err(message)?;
    std::fs::write(&out_path, format!("{body}\n")).map_err(message)?;
    Ok(load_site_theme(Some(resolved), content_dir))
}

fn probe_url(raw_url: &str) -> bool {
    let Some(rest) = raw_url.strip_prefix("http://").or_else(|| raw_url.strip_prefix("https://")) else {
        return false;
    };
    let host_port = rest.split('/').next().unwrap_or("");
    let default_port = if raw_url.starts_with("https://") { 443 } else { 80 };
    let target = if host_port.contains(':') {
        host_port.to_string()
    } else {
        format!("{host_port}:{default_port}")
    };
    let Ok(mut addrs) = target.to_socket_addrs() else { return false };
    let Some(addr) = addrs.next() else { return false };
    TcpStream::connect_timeout(&addr, Duration::from_millis(350)).is_ok()
}

fn push_log(logs: &Arc<Mutex<Vec<String>>>, line: String) {
    if line.trim().is_empty() {
        return;
    }
    if let Ok(mut guard) = logs.lock() {
        guard.push(line);
        if guard.len() > 80 {
            let drain = guard.len() - 80;
            guard.drain(0..drain);
        }
    }
}

fn build_frontend_status(state: &FrontendState, url: Option<String>, server_url: Option<String>) -> FrontendStatus {
    let cfg = read_editor_config();
    let resolved_live = url.filter(|s| !s.trim().is_empty()).or(cfg.live_url).unwrap_or_else(|| "http://my-website.localhost".into());
    let resolved_server = server_url.filter(|s| !s.trim().is_empty()).or(cfg.server_url).unwrap_or_else(|| "http://127.0.0.1:3001".into());
    let reachable = probe_url(&resolved_server);
    let mut guard = state.0.lock().ok();
    let mut managed_running = false;
    let mut pid = None;
    let mut dir = cfg.frontend_dir;
    let mut command = Some(cfg.frontend_cmd.unwrap_or_else(|| "corepack pnpm start:frontend".into()));
    let mut logs = Vec::new();
    if let Some(Some(proc)) = guard.as_deref_mut() {
        dir = Some(proc.dir.clone());
        command = Some(proc.command.clone());
        if let Ok(l) = proc.logs.lock() {
            logs = l.clone();
        }
        if matches!(proc.child.try_wait(), Ok(None)) {
            managed_running = true;
            pid = Some(proc.child.id());
        }
    }
    FrontendStatus {
        reachable,
        managed_running,
        pid,
        dir,
        command,
        live_url: Some(resolved_live),
        server_url: Some(resolved_server),
        logs,
    }
}

#[tauri::command]
fn frontend_status(state: State<'_, FrontendState>, url: Option<String>, server_url: Option<String>) -> FrontendStatus {
    build_frontend_status(&state, url, server_url)
}

#[tauri::command]
fn frontend_start(state: State<'_, FrontendState>, dir: Option<String>, command: Option<String>, url: Option<String>, server_url: Option<String>) -> Result<FrontendStatus, String> {
    let cfg = read_editor_config();
    let cfg_path = active_config_path();
    let base = cfg_path.parent().unwrap_or_else(|| Path::new("."));
    let resolved_dir = dir
        .and_then(|s| resolve_dir_entry(base, &s))
        .or(cfg.frontend_dir)
        .ok_or("Frontend folder is not configured")?;
    if !Path::new(&resolved_dir).is_dir() {
        return Err(format!("Frontend folder not found: {resolved_dir}"));
    }
    let cmd_str = command
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or(cfg.frontend_cmd)
        .unwrap_or_else(|| "corepack pnpm start:frontend".into());
    let check_live = url.clone().or(cfg.live_url).unwrap_or_else(|| "http://my-website.localhost".into());
    let check_server = server_url.clone().or(cfg.server_url).unwrap_or_else(|| "http://127.0.0.1:3001".into());
    let current = build_frontend_status(&state, Some(check_live.clone()), Some(check_server.clone()));
    if !current.managed_running && !current.reachable {
        let logs = Arc::new(Mutex::new(vec![format!("$ {cmd_str}  (in {resolved_dir})")]));
        #[cfg(not(windows))]
        let mut cmd = {
            let mut c = Command::new("sh");
            c.arg("-lc").arg(&cmd_str);
            c
        };
        #[cfg(windows)]
        let mut cmd = {
            let mut c = Command::new("cmd");
            c.args(["/C", &cmd_str]);
            c
        };
        cmd.current_dir(&resolved_dir).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        let mut child = cmd.spawn().map_err(message)?;
        if let Some(stdout) = child.stdout.take() {
            let log_ref = Arc::clone(&logs);
            std::thread::spawn(move || {
                for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                    push_log(&log_ref, line);
                }
            });
        }
        if let Some(stderr) = child.stderr.take() {
            let log_ref = Arc::clone(&logs);
            std::thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    push_log(&log_ref, line);
                }
            });
        }
        *state.0.lock().map_err(message)? = Some(ManagedFrontend { child, dir: resolved_dir, command: cmd_str, logs });
    }
    Ok(build_frontend_status(&state, Some(check_live), Some(check_server)))
}

fn kill_frontend_process(proc: &mut ManagedFrontend) {
    let pid = proc.child.id();
    #[cfg(unix)]
    {
        let pgid = format!("-{pid}");
        let _ = Command::new("kill").args(["-TERM", &pgid]).status();
        std::thread::sleep(Duration::from_millis(120));
        if matches!(proc.child.try_wait(), Ok(None)) {
            let _ = Command::new("kill").args(["-KILL", &pgid]).status();
        }
    }
    let _ = proc.child.kill();
    let _ = proc.child.wait();
}

#[tauri::command]
fn frontend_stop(state: State<'_, FrontendState>, url: Option<String>, server_url: Option<String>) -> FrontendStatus {
    if let Ok(mut guard) = state.0.lock()
        && let Some(proc) = guard.as_mut()
    {
        kill_frontend_process(proc);
    }
    build_frontend_status(&state, url, server_url)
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
                Response::builder()
                    .status(200)
                    .header("content-type", mime_for(&file))
                    .header("access-control-allow-origin", "*")
                    .body(bytes)
                    .ok()
            })();
            response.unwrap_or_else(|| Response::builder().status(404).body(Vec::new()).unwrap())
        })
        .setup(|app| {
            app.manage(WatchState::default());
            app.manage(FrontendState::default());
            #[cfg(target_os = "macos")]
            set_macos_app_icon();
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
            save_editor_config,
            load_site_theme,
            save_block_contract,
            frontend_status,
            frontend_start,
            frontend_stop,
            open_external_url
        ])
        .build(tauri::generate_context!())
        .expect("error while building tailless")
        .run(|app, event| {
            match event {
                RunEvent::Ready => {
                    #[cfg(target_os = "macos")]
                    set_macos_app_icon();
                }
                RunEvent::Exit => {
                    if let Ok(mut guard) = app.state::<FrontendState>().0.lock()
                        && let Some(proc) = guard.as_mut()
                    {
                        kill_frontend_process(proc);
                    }
                }
                _ => {}
            }
        });
}

#[cfg(target_os = "macos")]
fn set_macos_app_icon() {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    const ICON_BYTES: &[u8] = include_bytes!("../icons/icon.png");
    if let Some(mtm) = MainThreadMarker::new() {
        let data = NSData::with_bytes(ICON_BYTES);
        if let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) {
            let app = NSApplication::sharedApplication(mtm);
            unsafe {
                app.setApplicationIconImage(Some(&image));
            }
        }
    }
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
        let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tailless-core/tailless-spec/fixtures");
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
