use std::fs;
use std::path::PathBuf;

use serde_json::json;
use tailless_store::{apply, apply_to_file, load, save, validate, Graph, Node, Op, StoreError};

fn fixtures() -> Vec<PathBuf> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures");
    let mut paths: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|e| e == "json")).collect();
    paths.sort();
    paths
}

fn uscis() -> Graph {
    load(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/design-system-operations-at-uscis.json")).unwrap().graph
}

fn paragraph(id: &str, text: &str) -> Node {
    serde_json::from_value(json!({ "id": id, "type": "paragraph", "inline": [{ "text": text }] })).unwrap()
}

#[test]
fn every_fixture_is_valid_and_round_trips() {
    let paths = fixtures();
    assert_eq!(paths.len(), 28);
    for path in paths {
        let loaded = load(&path).unwrap();
        assert_eq!(validate(&loaded.graph), Vec::<String>::new(), "{}", path.display());
        let text = tailless_store::to_canonical_json(&loaded.graph);
        let again: Graph = serde_json::from_str(&text).unwrap();
        assert_eq!(again, loaded.graph, "{}", path.display());
    }
}

#[test]
fn set_inline_and_fields() {
    let graph = uscis();
    let next = apply(&graph, &[
        Op::SetInline { node: "heading-starting-small".into(), inline: json!([{ "text": "Starting ", "marks": ["em"] }, { "text": "small" }]) },
        Op::SetFields { node: "image-us-department-of-homeland".into(), fields: serde_json::from_value(json!({ "style": { "align": "left" }, "href": null })).unwrap() },
    ]).unwrap();
    assert_eq!(Graph::plain_text(&next.nodes["heading-starting-small"]), "Starting small");
    assert_eq!(next.nodes["image-us-department-of-homeland"].fields["style"]["align"], "left");
}

#[test]
fn insert_move_delete_keep_the_tree_consistent() {
    let graph = uscis();
    let first = graph.doc.children[0].clone();
    let next = apply(&graph, &[
        Op::Insert { node: paragraph("p-new", "Hello"), parent: None, index: 1 },
        Op::Move { node: "p-new".into(), parent: Some("group-impact-panel-impact".into()), index: 0 },
        Op::Delete { node: "columns-impact".into() },
    ]).unwrap();
    assert_eq!(next.doc.children[0], first);
    assert_eq!(next.nodes["p-new"].parent.as_deref(), Some("group-impact-panel-impact"));
    assert_eq!(next.nodes["group-impact-panel-impact"].children.as_ref().unwrap()[0], "p-new");
    assert!(!next.nodes.contains_key("heading-impact"), "subtree of a deleted node is removed");
    assert!(validate(&next).is_empty());
}

#[test]
fn bad_operations_change_nothing() {
    let graph = uscis();
    assert!(matches!(apply(&graph, &[Op::Move { node: "group-impact-panel-impact".into(), parent: Some("column-impact-copy-impact".into()), index: 0 }]), Err(StoreError::Op { .. })));
    assert!(matches!(apply(&graph, &[Op::Insert { node: paragraph("p-x", "x"), parent: Some("heading-starting-small".into()), index: 0 }]), Err(StoreError::Op { .. })));
    assert!(matches!(apply(&graph, &[Op::SetInline { node: "heading-starting-small".into(), inline: json!([{ "text": "x", "marks": ["blink"] }]) }]), Err(StoreError::Invalid(_))));
    assert!(matches!(apply(&graph, &[Op::SetFields { node: "heading-starting-small".into(), fields: serde_json::from_value(json!({ "id": "other" })).unwrap() }]), Err(StoreError::Op { .. })));
}

#[test]
fn writes_are_guarded_by_revision() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("doc.json");
    fs::copy(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/skonk-works-e879e84fec25.json"), &path).unwrap();
    let loaded = load(&path).unwrap();
    let first_child = loaded.graph.doc.children[0].clone();
    let saved = apply_to_file(&path, &loaded.revision, &[Op::Delete { node: first_child.clone() }]).unwrap();
    assert!(!load(&path).unwrap().graph.nodes.contains_key(&first_child));
    // A writer still holding the old revision is refused.
    assert!(matches!(save(&path, &loaded.graph, &loaded.revision), Err(StoreError::Conflict { .. })));
    assert_eq!(load(&path).unwrap().revision, saved.revision);
}

#[test]
fn set_type_keeps_the_node_and_respects_children() {
    let graph = uscis();
    let ops: Vec<Op> = serde_json::from_value(json!([
        { "op": "setType", "node": "heading-starting-small", "type": "paragraph" },
        { "op": "setFields", "node": "heading-starting-small", "fields": { "level": null } },
    ]))
    .unwrap();
    let next = apply(&graph, &ops).unwrap();
    assert_eq!(next.nodes["heading-starting-small"].kind, "paragraph");
    assert_eq!(next.nodes["heading-starting-small"].fields.get("inline"), graph.nodes["heading-starting-small"].fields.get("inline"));
    let container = graph.nodes.values().find(|n| n.children.as_ref().is_some_and(|c| !c.is_empty())).unwrap();
    let refused = apply(&graph, &[Op::SetType { node: container.id.clone(), kind: "paragraph".into() }]);
    assert!(matches!(refused, Err(StoreError::Op { .. })));
}

#[test]
fn set_doc_changes_metadata_but_not_identity() {
    let graph = uscis();
    let ops: Vec<Op> = serde_json::from_value(json!([{ "op": "setDoc", "fields": { "title": "New title", "excerpt": null } }])).unwrap();
    let next = apply(&graph, &ops).unwrap();
    assert_eq!(next.doc.title, "New title");
    assert!(!next.doc.meta.contains_key("excerpt"));
    assert_eq!(next.doc.children, graph.doc.children);
    let refused = apply(&graph, &serde_json::from_value::<Vec<Op>>(json!([{ "op": "setDoc", "fields": { "id": "other" } }])).unwrap());
    assert!(matches!(refused, Err(StoreError::Op { .. })));
}

#[test]
fn set_asset_adds_and_removes_unreferenced_assets() {
    let graph = uscis();
    let ops: Vec<Op> = serde_json::from_value(json!([
        { "op": "setAsset", "id": "asset-new", "asset": { "src": "https://example.org/a.png", "alt": "A" } },
        { "op": "insert", "node": { "id": "image-new", "type": "image", "asset": "asset-new" }, "parent": null, "index": 0 },
    ]))
    .unwrap();
    let next = apply(&graph, &ops).unwrap();
    assert_eq!(next.assets["asset-new"].src, "https://example.org/a.png");
    let still_used = apply(&next, &serde_json::from_value::<Vec<Op>>(json!([{ "op": "setAsset", "id": "asset-new", "asset": null }])).unwrap());
    assert!(matches!(still_used, Err(StoreError::Invalid(_))));
    let removed = apply(&next, &serde_json::from_value::<Vec<Op>>(json!([{ "op": "delete", "node": "image-new" }, { "op": "setAsset", "id": "asset-new", "asset": null }])).unwrap()).unwrap();
    assert!(!removed.assets.contains_key("asset-new"));
    let missing_src = apply(&graph, &serde_json::from_value::<Vec<Op>>(json!([{ "op": "setAsset", "id": "asset-x", "asset": { "alt": "no src" } }])).unwrap());
    assert!(matches!(missing_src, Err(StoreError::Op { .. })));
}

#[test]
fn create_makes_a_valid_document_without_overwriting() {
    let dir = std::env::temp_dir().join(format!("tailless-create-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let (first, loaded) = tailless_store::create(&dir, "post", "Hello, World!").unwrap();
    assert_eq!(first.file_name().unwrap(), "hello-world.json");
    assert_eq!(loaded.graph.doc.title, "Hello, World!");
    assert_eq!(load(&first).unwrap().revision, loaded.revision);
    let (second, _) = tailless_store::create(&dir, "post", "Hello world").unwrap();
    assert_eq!(second.file_name().unwrap(), "hello-world-2.json");
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn unknown_top_level_fields_survive_a_save() {
    let mut value = serde_json::to_value(uscis()).unwrap();
    value["report"] = json!({ "raw": [], "droppedAttrs": {} });
    let dir = std::env::temp_dir().join(format!("tailless-extra-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let file = dir.join("doc.json");
    fs::write(&file, serde_json::to_string(&value).unwrap()).unwrap();
    let loaded = load(&file).unwrap();
    let ops = vec![Op::SetDoc { fields: serde_json::from_value(json!({ "title": "Changed" })).unwrap() }];
    apply_to_file(&file, &loaded.revision, &ops).unwrap();
    let saved: serde_json::Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
    assert_eq!(saved["report"], json!({ "raw": [], "droppedAttrs": {} }));
    assert_eq!(saved["doc"]["title"], "Changed");
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn rich_footnote_children_validate_and_satisfy_refs() {
    let graph = uscis();
    let last_index = graph.doc.children.len();
    let ops: Vec<Op> = serde_json::from_value(json!([
        { "op": "insert", "node": { "id": "footnotes-1", "type": "footnotes", "children": [] }, "parent": null, "index": last_index },
        { "op": "insert", "node": { "id": "fn-rich", "type": "footnote", "children": [] }, "parent": "footnotes-1", "index": 0 },
        { "op": "insert", "node": { "id": "p-fn-body", "type": "paragraph", "inline": [{ "text": "Expanded note." }] }, "parent": "fn-rich", "index": 0 },
        { "op": "setInline", "node": "heading-starting-small", "inline": [{ "text": "Intro" }, { "type": "footnoteRef", "note": "fn-rich", "label": "1" }] },
    ]))
    .unwrap();
    let next = apply(&graph, &ops).unwrap();
    assert!(validate(&next).is_empty());
}

#[test]
fn rename_moves_the_file_and_updates_slug_and_id() {
    let dir = std::env::temp_dir().join(format!("tailless-rename-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let (untitled, _) = tailless_store::create(&dir, "post", "Untitled").unwrap();
    tailless_store::create(&dir, "post", "Taken name").unwrap();
    let (renamed, loaded) = tailless_store::rename(&untitled, "Taken name").unwrap();
    assert_eq!(renamed.file_name().unwrap(), "taken-name-2.json");
    assert!(!untitled.exists());
    assert_eq!(loaded.graph.doc.slug, "taken-name-2");
    assert_eq!(loaded.graph.doc.id, "post-taken-name-2");
    assert_eq!(load(&renamed).unwrap().revision, loaded.revision);
    // Renaming to its own name keeps the file.
    let (same, _) = tailless_store::rename(&renamed, "taken-name-2").unwrap();
    assert_eq!(same, renamed);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn canonical_json_keeps_nodes_in_reading_order() {
    let dir = std::env::temp_dir().join(format!("tailless-order-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let file = dir.join("doc.json");
    fs::copy(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/design-system-operations-at-uscis.json"), &file).unwrap();
    let initial = load(&file).unwrap();
    save(&file, &initial.graph, &initial.revision).unwrap();
    let normalized = load(&file).unwrap();
    let index = normalized.graph.doc.children.iter().position(|id| normalized.graph.nodes[id].children.is_none()).unwrap();
    let target = normalized.graph.doc.children[index].clone();
    let deleted = apply_to_file(&file, &normalized.revision, &[Op::Delete { node: target.clone() }]).unwrap();
    let mut restored_node = normalized.graph.nodes[&target].clone();
    restored_node.parent = None;
    let restored = apply_to_file(&file, &deleted.revision, &[Op::Insert { node: restored_node, parent: None, index }]).unwrap();
    assert_eq!(restored.revision, normalized.revision);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn list_duplicate_and_delete_documents_across_subfolders() {
    let dir = tempfile::tempdir().unwrap();
    let posts = dir.path().join("posts");
    let media = dir.path().join("media");
    fs::create_dir_all(&posts).unwrap();
    fs::create_dir_all(&media).unwrap();
    fs::write(media.join("ignored.json"), "{}").unwrap();
    fs::write(dir.path().join("settings.json"), r#"{"heading":"Hi"}"#).unwrap();

    let (first, _) = tailless_store::create(&posts, "post", "First Post").unwrap();
    let (dup, dup_loaded) = tailless_store::duplicate_document(&first).unwrap();
    assert_eq!(dup.file_name().unwrap(), "first-post-copy.json");
    assert_eq!(dup_loaded.graph.doc.title, "First Post (copy)");

    let docs = tailless_store::list_documents(dir.path()).unwrap();
    assert_eq!(docs.len(), 2);
    tailless_store::delete_document(&dup).unwrap();
    assert_eq!(tailless_store::list_documents(dir.path()).unwrap().len(), 1);
}

#[test]
fn import_media_deduplicates_probes_dimensions_and_blocks_traversal() {
    let dir = tempfile::tempdir().unwrap();
    // Minimal 12x34 PNG header (signature + IHDR chunk)
    let mut png = Vec::from(*b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR");
    png.extend_from_slice(&12u32.to_be_bytes());
    png.extend_from_slice(&34u32.to_be_bytes());
    png.extend_from_slice(&[8, 6, 0, 0, 0]);

    let first = tailless_store::import_media_bytes(dir.path(), "Hero Photo!.png", &png).unwrap();
    assert_eq!(first.width, Some(12));
    assert_eq!(first.height, Some(34));
    assert_eq!(first.kind, "image");
    assert!(first.src.starts_with("media/hero-photo-"));
    assert!(tailless_store::resolve_media_path(dir.path(), &first.src).is_some());
    assert!(tailless_store::resolve_media_path(dir.path(), "../etc/passwd").is_none());

    let second = tailless_store::import_media_bytes(dir.path(), "Hero Photo!.png", &png).unwrap();
    assert_eq!(first.src, second.src);
}
