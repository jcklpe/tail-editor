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
    assert_eq!(paths.len(), 25);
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
