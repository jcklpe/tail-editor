use std::io::Write;
use std::process::{Command, Stdio};

#[test]
fn mcp_stdio_lifecycle_and_tools() {
    let dir = tempfile::tempdir().unwrap();
    let bin = env!("CARGO_BIN_EXE_tailless-mcp");
    let mut child = Command::new(bin)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();

    let requests = [
        serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} }),
        serde_json::json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
        serde_json::json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
        serde_json::json!({
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": { "name": "create_document", "arguments": { "dir": dir.path(), "title": "MCP Doc", "kind": "post" } }
        }),
        serde_json::json!({
            "jsonrpc": "2.0", "id": 4, "method": "tools/call",
            "params": { "name": "list_documents", "arguments": { "dir": dir.path() } }
        }),
    ];
    {
        let stdin = child.stdin.as_mut().unwrap();
        for req in &requests {
            writeln!(stdin, "{req}").unwrap();
        }
    }
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    let lines: Vec<serde_json::Value> = String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(lines.len(), 4);
    assert_eq!(lines[0]["result"]["serverInfo"]["name"], "tailless-mcp");
    assert_eq!(lines[1]["result"]["tools"].as_array().unwrap().len(), 11);
    let created_text = lines[2]["result"]["content"][0]["text"].as_str().unwrap();
    let created: serde_json::Value = serde_json::from_str(created_text).unwrap();
    let doc_path = created["path"].as_str().unwrap();
    assert!(std::path::Path::new(doc_path).exists());
    let list_text = lines[3]["result"]["content"][0]["text"].as_str().unwrap();
    let listed: serde_json::Value = serde_json::from_str(list_text).unwrap();
    assert_eq!(listed["documents"].as_array().unwrap().len(), 1);
}
