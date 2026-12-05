// Whole-graph validation. Every write runs this on the result before touching disk.
use std::collections::{HashMap, HashSet};

use serde_json::Value;

use crate::graph::{Graph, LEAF_TYPES, MARKS, NODE_TYPES, SCHEMA, SPAN_FIELDS};

// Returns every problem found; an empty list means the graph is valid.
pub fn validate(graph: &Graph) -> Vec<String> {
    let mut errors = Vec::new();

    if graph.doc.schema != SCHEMA {
        errors.push(format!("doc.schema is {:?}, expected {SCHEMA:?}", graph.doc.schema));
    }

    for (key, node) in &graph.nodes {
        if key != &node.id {
            errors.push(format!("node key {key:?} does not match its id {:?}", node.id));
        }
        if !NODE_TYPES.contains(&node.kind.as_str()) {
            errors.push(format!("{key}: unknown type {:?}", node.kind));
        }
        if LEAF_TYPES.contains(&node.kind.as_str()) && node.children.as_ref().is_some_and(|c| !c.is_empty()) {
            errors.push(format!("{key}: {} nodes cannot have children", node.kind));
        }
    }

    // Tree structure: every listed child exists, is listed once, and points back at its parent.
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut check_children = |parent: Option<&str>, children: &[String], errors: &mut Vec<String>| {
        for child in children {
            *seen.entry(child.clone()).or_default() += 1;
            match graph.nodes.get(child) {
                None => errors.push(format!("{}: child {child:?} does not exist", parent.unwrap_or("doc"))),
                Some(node) if node.parent.as_deref() != parent => errors.push(format!(
                    "{child}: parent is {:?} but it is listed under {:?}",
                    node.parent,
                    parent.unwrap_or("doc")
                )),
                Some(_) => {}
            }
        }
    };
    check_children(None, &graph.doc.children, &mut errors);
    for node in graph.nodes.values() {
        if let Some(children) = &node.children {
            check_children(Some(&node.id), children, &mut errors);
        }
    }
    for (id, count) in &seen {
        if *count > 1 {
            errors.push(format!("{id}: listed as a child {count} times"));
        }
    }

    // Reachability from the top level catches orphans and cycles.
    let mut reachable: HashSet<&str> = HashSet::new();
    let mut stack: Vec<&str> = graph.doc.children.iter().map(String::as_str).collect();
    while let Some(id) = stack.pop() {
        if !reachable.insert(id) {
            continue;
        }
        if let Some(children) = graph.nodes.get(id).and_then(|n| n.children.as_ref()) {
            stack.extend(children.iter().map(String::as_str));
        }
    }
    for id in graph.nodes.keys() {
        if !reachable.contains(id.as_str()) {
            errors.push(format!("{id}: not reachable from the document"));
        }
    }

    // Asset references.
    let asset_exists = |value: Option<&Value>| value.and_then(Value::as_str).is_none_or(|id| graph.assets.contains_key(id));
    if !asset_exists(graph.doc.meta.get("featured")) {
        errors.push("doc.featured: asset does not exist".into());
    }
    for (key, asset) in &graph.assets {
        if key != &asset.id {
            errors.push(format!("asset key {key:?} does not match its id {:?}", asset.id));
        }
    }

    let mut note_ids: HashSet<&str> = graph
        .nodes
        .values()
        .filter(|n| n.kind == "footnotes")
        .flat_map(|n| n.fields.get("notes").and_then(Value::as_array).into_iter().flatten())
        .filter_map(|note| note.get("id").and_then(Value::as_str))
        .collect();
    note_ids.extend(
        graph
            .nodes
            .values()
            .filter(|n| n.kind == "footnote")
            .map(|n| n.id.as_str()),
    );
    let has_footnotes = graph.nodes.values().any(|n| n.kind == "footnotes");

    for node in graph.nodes.values() {
        if !asset_exists(node.fields.get("asset")) {
            errors.push(format!("{}: asset {} does not exist", node.id, node.fields["asset"]));
        }
        for field in SPAN_FIELDS {
            if let Some(value) = node.fields.get(*field) {
                check_spans(&format!("{}.{field}", node.id), value, graph, has_footnotes, &note_ids, &mut errors);
            }
        }
        if let Some(notes) = node.fields.get("notes").and_then(Value::as_array) {
            for (index, note) in notes.iter().enumerate() {
                match note.get("inline") {
                    Some(spans) => check_spans(&format!("{}.notes[{index}]", node.id), spans, graph, false, &note_ids, &mut errors),
                    None => errors.push(format!("{}.notes[{index}]: missing inline", node.id)),
                }
            }
        }
        if node.kind == "heading" {
            match node.fields.get("level").and_then(Value::as_u64) {
                Some(1..=6) => {}
                _ => errors.push(format!("{}: heading level must be 1-6", node.id)),
            }
        }
    }

    errors
}

fn check_spans(at: &str, value: &Value, graph: &Graph, check_notes: bool, note_ids: &HashSet<&str>, errors: &mut Vec<String>) {
    let Some(spans) = value.as_array() else {
        errors.push(format!("{at}: spans must be a list"));
        return;
    };
    for (index, span) in spans.iter().enumerate() {
        let at = format!("{at}[{index}]");
        match span.get("type").and_then(Value::as_str) {
            Some("footnoteRef") => {
                let note = span.get("note").and_then(Value::as_str);
                let label = span.get("label").and_then(Value::as_str);
                match (note, label) {
                    (Some(note), Some(_)) if check_notes && !note_ids.contains(note) => {
                        errors.push(format!("{at}: footnote {note:?} does not exist"));
                    }
                    (Some(_), Some(_)) => {}
                    _ => errors.push(format!("{at}: footnoteRef needs note and label")),
                }
            }
            Some("inlineImage") => match span.get("asset").and_then(Value::as_str) {
                Some(id) if graph.assets.contains_key(id) => {}
                _ => errors.push(format!("{at}: inlineImage asset does not exist")),
            },
            Some(other) => errors.push(format!("{at}: unknown span type {other:?}")),
            None => {
                if span.get("text").and_then(Value::as_str).is_none() {
                    errors.push(format!("{at}: text span needs text"));
                }
                if let Some(marks) = span.get("marks") {
                    let ok = marks.as_array().is_some_and(|marks| {
                        marks.iter().all(|m| m.as_str().is_some_and(|m| MARKS.contains(&m.split(':').next().unwrap_or(""))))
                    });
                    if !ok {
                        errors.push(format!("{at}: unknown or malformed marks {marks}"));
                    }
                }
                if span.get("href").is_some_and(|h| !h.is_string()) {
                    errors.push(format!("{at}: href must be a string"));
                }
            }
        }
    }
}
