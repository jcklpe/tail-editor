// The single write path: operations applied to a copy of the graph, validated as a batch.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::graph::{Asset, Doc, Graph, Node, LEAF_TYPES};
use crate::validate::validate;
use crate::StoreError;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Op {
    SetInline { node: String, inline: Value },
    SetFields { node: String, fields: Map<String, Value> },
    Insert { node: Node, parent: Option<String>, index: usize },
    Move { node: String, parent: Option<String>, index: usize },
    Delete { node: String },
    SetType {
        node: String,
        #[serde(rename = "type")]
        kind: String,
    },
    SetDoc { fields: Map<String, Value> },
    // Adds or replaces an asset (`src` required); `null` removes it. Validation rejects removing an asset that is still referenced.
    SetAsset { id: String, asset: Option<Map<String, Value>> },
}

const RESERVED_FIELDS: &[&str] = &["id", "type", "parent", "children"];
const RESERVED_DOC_FIELDS: &[&str] = &["schema", "id", "children"];

// Applies operations in order and returns the new graph. Nothing is changed if any operation or the final validation fails.
pub fn apply(graph: &Graph, ops: &[Op]) -> Result<Graph, StoreError> {
    let mut next = graph.clone();
    for (index, op) in ops.iter().enumerate() {
        apply_one(&mut next, op).map_err(|message| StoreError::Op { index, message })?;
    }
    let errors = validate(&next);
    if errors.is_empty() { Ok(next) } else { Err(StoreError::Invalid(errors)) }
}

fn apply_one(graph: &mut Graph, op: &Op) -> Result<(), String> {
    match op {
        Op::SetInline { node, inline } => {
            let target = graph.nodes.get_mut(node).ok_or_else(|| format!("no node {node:?}"))?;
            target.fields.insert("inline".into(), inline.clone());
        }
        Op::SetFields { node, fields } => {
            let target = graph.nodes.get_mut(node).ok_or_else(|| format!("no node {node:?}"))?;
            for (key, value) in fields {
                if RESERVED_FIELDS.contains(&key.as_str()) {
                    return Err(format!("{key:?} cannot be set with setFields"));
                }
                if value.is_null() {
                    target.fields.remove(key);
                } else {
                    target.fields.insert(key.clone(), value.clone());
                }
            }
        }
        Op::Insert { node, parent, index } => {
            if graph.nodes.contains_key(&node.id) {
                return Err(format!("node {:?} already exists", node.id));
            }
            if node.children.as_ref().is_some_and(|c| !c.is_empty()) {
                return Err("insert adds a leaf; insert children with their own operations".into());
            }
            let siblings = graph.children_of_mut(parent.as_deref()).ok_or_else(|| format!("{parent:?} cannot hold children"))?;
            siblings.insert((*index).min(siblings.len()), node.id.clone());
            let mut node = node.clone();
            node.parent = parent.clone();
            graph.nodes.insert(node.id.clone(), node);
        }
        Op::Move { node, parent, index } => {
            if !graph.nodes.contains_key(node) {
                return Err(format!("no node {node:?}"));
            }
            if let Some(parent_id) = parent
                && graph.subtree(node).contains(parent_id)
            {
                return Err(format!("cannot move {node:?} inside itself"));
            }
            let old_parent = graph.nodes[node].parent.clone();
            if let Some(siblings) = graph.children_of_mut(old_parent.as_deref()) {
                siblings.retain(|id| id != node);
            }
            let siblings = graph.children_of_mut(parent.as_deref()).ok_or_else(|| format!("{parent:?} cannot hold children"))?;
            siblings.insert((*index).min(siblings.len()), node.clone());
            graph.nodes.get_mut(node).unwrap().parent = parent.clone();
        }
        Op::Delete { node } => {
            if !graph.nodes.contains_key(node) {
                return Err(format!("no node {node:?}"));
            }
            let parent = graph.nodes[node].parent.clone();
            if let Some(siblings) = graph.children_of_mut(parent.as_deref()) {
                siblings.retain(|id| id != node);
            }
            for id in graph.subtree(node) {
                graph.nodes.shift_remove(&id);
            }
        }
        Op::SetType { node, kind } => {
            let target = graph.nodes.get_mut(node).ok_or_else(|| format!("no node {node:?}"))?;
            let has_children = target.children.as_ref().is_some_and(|c| !c.is_empty());
            if has_children && LEAF_TYPES.contains(&kind.as_str()) {
                return Err(format!("{node:?} has children, so it cannot become a {kind:?}"));
            }
            target.kind = kind.clone();
            if LEAF_TYPES.contains(&kind.as_str()) {
                target.children = None;
            }
        }
        Op::SetDoc { fields } => {
            let mut doc = match serde_json::to_value(&graph.doc) {
                Ok(Value::Object(map)) => map,
                _ => return Err("document metadata is not an object".into()),
            };
            for (key, value) in fields {
                if RESERVED_DOC_FIELDS.contains(&key.as_str()) {
                    return Err(format!("{key:?} cannot be set with setDoc"));
                }
                if value.is_null() {
                    doc.remove(key);
                } else {
                    doc.insert(key.clone(), value.clone());
                }
            }
            graph.doc = serde_json::from_value::<Doc>(Value::Object(doc)).map_err(|error| error.to_string())?;
        }
        Op::SetAsset { id, asset: None } => {
            graph.assets.shift_remove(id).ok_or_else(|| format!("no asset {id:?}"))?;
        }
        Op::SetAsset { id, asset: Some(fields) } => {
            let mut fields = fields.clone();
            fields.insert("id".into(), Value::String(id.clone()));
            let asset: Asset = serde_json::from_value(Value::Object(fields)).map_err(|error| format!("asset {id:?}: {error}"))?;
            graph.assets.insert(id.clone(), asset);
        }
    }
    Ok(())
}
