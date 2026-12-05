// `tailless-mcp`: stdio JSON-RPC 2.0 MCP server exposing `tailless-store` operations to AI agents.
use std::io::{BufRead, Write};
use std::path::Path;

use serde_json::{json, Value};
use tailless_store::{apply_to_file, load, validate, Graph, Op};

fn main() {
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = std::io::BufWriter::new(stdout.lock());
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(req) = serde_json::from_str::<Value>(trimmed) else {
            let _ = writeln!(out, "{}", json!({ "jsonrpc": "2.0", "id": Value::Null, "error": { "code": -32700, "message": "parse error" } }));
            let _ = out.flush();
            continue;
        };
        if let Some(resp) = handle_request(&req) {
            let _ = writeln!(out, "{resp}");
            let _ = out.flush();
        }
    }
}

pub fn handle_request(req: &Value) -> Option<Value> {
    let id = req.get("id")?.clone();
    let method = req.get("method").and_then(Value::as_str).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or(Value::Null);
    let reply: Result<Value, Value> = match method {
        "initialize" => Ok(json!({
            "protocolVersion": "2024-11-05",
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "tailless-mcp", "version": env!("CARGO_PKG_VERSION") }
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tool_definitions() })),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match call_tool(name, &args) {
                Ok(result) => Ok(json!({
                    "content": [{ "type": "text", "text": serde_json::to_string_pretty(&result).unwrap_or_default() }]
                })),
                Err(message) => Ok(json!({
                    "isError": true,
                    "content": [{ "type": "text", "text": message }]
                })),
            }
        }
        _ => return Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": format!("unknown method {method:?}") } })),
    };
    match reply {
        Ok(result) => Some(json!({ "jsonrpc": "2.0", "id": id, "result": result })),
        Err(error) => Some(json!({ "jsonrpc": "2.0", "id": id, "error": error })),
    }
}

fn str_arg<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args.get(key).and_then(Value::as_str).ok_or_else(|| format!("missing string argument {key:?}"))
}

fn call_tool(name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "list_documents" => {
            let docs = tailless_store::list_documents(Path::new(str_arg(args, "dir")?)).map_err(|e| e.to_string())?;
            Ok(json!({ "documents": docs }))
        }
        "read_document" => {
            let loaded = load(Path::new(str_arg(args, "path")?)).map_err(|e| e.to_string())?;
            Ok(json!({ "revision": loaded.revision, "graph": loaded.graph }))
        }
        "outline_document" => {
            let loaded = load(Path::new(str_arg(args, "path")?)).map_err(|e| e.to_string())?;
            let mut items = Vec::new();
            fn walk(graph: &Graph, id: &str, depth: usize, out: &mut Vec<Value>) {
                let Some(node) = graph.nodes.get(id) else { return };
                let text: String = Graph::plain_text(node).chars().take(120).collect();
                out.push(json!({ "id": node.id, "type": node.kind, "depth": depth, "text": text }));
                for child in node.children.iter().flatten() {
                    walk(graph, child, depth + 1, out);
                }
            }
            for id in &loaded.graph.doc.children {
                walk(&loaded.graph, id, 0, &mut items);
            }
            Ok(json!({ "title": loaded.graph.doc.title, "revision": loaded.revision, "outline": items }))
        }
        "show_node" => {
            let loaded = load(Path::new(str_arg(args, "path")?)).map_err(|e| e.to_string())?;
            let node_id = str_arg(args, "node")?;
            if !loaded.graph.nodes.contains_key(node_id) {
                return Err(format!("no node {node_id:?}"));
            }
            fn nested(graph: &Graph, id: &str) -> Value {
                let node = &graph.nodes[id];
                let mut value = serde_json::to_value(node).expect("nodes serialize");
                if let Some(children) = &node.children {
                    value["children"] = Value::Array(children.iter().map(|c| nested(graph, c)).collect());
                }
                value
            }
            Ok(nested(&loaded.graph, node_id))
        }
        "validate_document" => {
            let loaded = load(Path::new(str_arg(args, "path")?)).map_err(|e| e.to_string())?;
            let errors = validate(&loaded.graph);
            Ok(json!({ "valid": errors.is_empty(), "errors": errors, "revision": loaded.revision }))
        }
        "apply_ops" => {
            let path = Path::new(str_arg(args, "path")?);
            let ops_val = args.get("ops").ok_or_else(|| "missing \"ops\" array".to_string())?;
            let ops: Vec<Op> = serde_json::from_value(ops_val.clone()).map_err(|e| format!("invalid ops: {e}"))?;
            let base = match args.get("base").and_then(Value::as_str) {
                Some(b) => b.to_string(),
                None => tailless_store::current_revision(path).map_err(|e| e.to_string())?,
            };
            let saved = apply_to_file(path, &base, &ops).map_err(|e| e.to_string())?;
            Ok(json!({ "applied": ops.len(), "revision": saved.revision, "doc": saved.graph.doc }))
        }
        "create_document" => {
            let dir = Path::new(str_arg(args, "dir")?);
            let title = str_arg(args, "title")?;
            let kind = args.get("kind").and_then(Value::as_str).unwrap_or("post");
            let (path, loaded) = tailless_store::create(dir, kind, title).map_err(|e| e.to_string())?;
            Ok(json!({ "path": path, "revision": loaded.revision, "doc": loaded.graph.doc }))
        }
        "rename_document" => {
            let path = Path::new(str_arg(args, "path")?);
            let slug = str_arg(args, "slug")?;
            let (next_path, loaded) = tailless_store::rename(path, slug).map_err(|e| e.to_string())?;
            Ok(json!({ "path": next_path, "revision": loaded.revision, "doc": loaded.graph.doc }))
        }
        "duplicate_document" => {
            let path = Path::new(str_arg(args, "path")?);
            let (next_path, loaded) = tailless_store::duplicate_document(path).map_err(|e| e.to_string())?;
            Ok(json!({ "path": next_path, "revision": loaded.revision, "doc": loaded.graph.doc }))
        }
        "delete_document" => {
            let path = Path::new(str_arg(args, "path")?);
            tailless_store::delete_document(path).map_err(|e| e.to_string())?;
            Ok(json!({ "deleted": path }))
        }
        "import_media" => {
            let dir = Path::new(str_arg(args, "dir")?);
            let source = Path::new(str_arg(args, "sourcePath")?);
            let imported = tailless_store::import_media_file(dir, source).map_err(|e| e.to_string())?;
            Ok(serde_json::to_value(imported).expect("imported media serializes"))
        }
        _ => Err(format!("unknown tool {name:?}")),
    }
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "list_documents",
            "description": "List content-graph documents in a folder and its subfolders.",
            "inputSchema": { "type": "object", "properties": { "dir": { "type": "string" } }, "required": ["dir"] }
        },
        {
            "name": "read_document",
            "description": "Read a content-graph JSON file and its current revision.",
            "inputSchema": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] }
        },
        {
            "name": "outline_document",
            "description": "Return a document's block tree outline with node IDs, types, depths, and text previews.",
            "inputSchema": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] }
        },
        {
            "name": "show_node",
            "description": "Return one node and its descendants nested under children.",
            "inputSchema": { "type": "object", "properties": { "path": { "type": "string" }, "node": { "type": "string" } }, "required": ["path", "node"] }
        },
        {
            "name": "validate_document",
            "description": "Validate a content-graph document against schema and structural rules.",
            "inputSchema": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] }
        },
        {
            "name": "apply_ops",
            "description": "Apply validated operations atomically to a document. Pass base revision for optimistic concurrency.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "base": { "type": "string" },
                    "ops": { "type": "array", "items": { "type": "object" } }
                },
                "required": ["path", "ops"]
            }
        },
        {
            "name": "create_document",
            "description": "Create a new content-graph document in dir with a free filename.",
            "inputSchema": {
                "type": "object",
                "properties": { "dir": { "type": "string" }, "title": { "type": "string" }, "kind": { "type": "string" } },
                "required": ["dir", "title"]
            }
        },
        {
            "name": "rename_document",
            "description": "Give a document a new slug, renaming its file and updating doc.slug and doc.id.",
            "inputSchema": {
                "type": "object",
                "properties": { "path": { "type": "string" }, "slug": { "type": "string" } },
                "required": ["path", "slug"]
            }
        },
        {
            "name": "duplicate_document",
            "description": "Duplicate a content-graph document in the same folder.",
            "inputSchema": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] }
        },
        {
            "name": "delete_document",
            "description": "Delete a content-graph document file.",
            "inputSchema": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] }
        },
        {
            "name": "import_media",
            "description": "Import a local image or video into <dir>/media/ with SHA-256 deduplication and dimension probing.",
            "inputSchema": {
                "type": "object",
                "properties": { "dir": { "type": "string" }, "sourcePath": { "type": "string" } },
                "required": ["dir", "sourcePath"]
            }
        }
    ])
}
