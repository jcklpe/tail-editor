// The content graph data model. See docs/content-graph.md for the format.
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub const SCHEMA: &str = "content-graph/0.1";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Graph {
    pub doc: Doc,
    pub nodes: IndexMap<String, Node>,
    #[serde(default)]
    pub assets: IndexMap<String, Asset>,
    // Top-level fields the store does not use (a converter's report, say), kept so saving never drops them.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Doc {
    pub schema: String,
    pub id: String,
    pub kind: String,
    #[serde(default)]
    pub slug: String,
    #[serde(default)]
    pub title: String,
    // Excerpt, date, featured asset and any future metadata.
    #[serde(flatten)]
    pub meta: Map<String, Value>,
    #[serde(default)]
    pub children: Vec<String>,
}

// Field order matters for stable, readable files: id and type first, content fields next, tree links last.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Node {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(flatten)]
    pub fields: Map<String, Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<String>>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Asset {
    pub id: String,
    pub src: String,
    #[serde(flatten)]
    pub fields: Map<String, Value>,
}

pub const NODE_TYPES: &[&str] = &[
    "paragraph",
    "heading",
    "list",
    "listItem",
    "quote",
    "pullquote",
    "image",
    "gallery",
    "megaGallery",
    "group",
    "columns",
    "column",
    "mediaText",
    "code",
    "embed",
    "video",
    "separator",
    "footnotes",
    "raw",
];

// Types that never hold child nodes.
pub const LEAF_TYPES: &[&str] = &[
    "paragraph",
    "heading",
    "pullquote",
    "image",
    "code",
    "embed",
    "video",
    "separator",
    "footnotes",
    "raw",
];

// Fields that hold span lists.
pub const SPAN_FIELDS: &[&str] = &["inline", "caption", "citation"];

pub const MARKS: &[&str] = &[
    "strong",
    "em",
    "code",
    "sup",
    "sub",
    "s",
    "underline",
    "kbd",
    "highlight",
];

impl Graph {
    // Child IDs of a parent, or the document's top level for `None`.
    pub fn children_of(&self, parent: Option<&str>) -> Option<&Vec<String>> {
        match parent {
            None => Some(&self.doc.children),
            Some(id) => self.nodes.get(id)?.children.as_ref(),
        }
    }

    pub fn children_of_mut(&mut self, parent: Option<&str>) -> Option<&mut Vec<String>> {
        match parent {
            None => Some(&mut self.doc.children),
            Some(id) => {
                let node = self.nodes.get_mut(id)?;
                if LEAF_TYPES.contains(&node.kind.as_str()) {
                    return None;
                }
                Some(node.children.get_or_insert_with(Vec::new))
            }
        }
    }

    // The node and all of its descendants, depth first.
    pub fn subtree(&self, id: &str) -> Vec<String> {
        let mut out = vec![id.to_string()];
        let mut index = 0;
        while index < out.len() {
            if let Some(children) = self.nodes.get(&out[index]).and_then(|n| n.children.as_ref()) {
                out.extend(children.iter().cloned());
            }
            index += 1;
        }
        out
    }

    // Plain text of a node's spans, for outlines and summaries.
    pub fn plain_text(node: &Node) -> String {
        node.fields
            .get("inline")
            .and_then(Value::as_array)
            .map(|spans| {
                spans
                    .iter()
                    .filter_map(|s| s.get("text").or_else(|| s.get("label")).and_then(Value::as_str))
                    .collect::<String>()
            })
            .unwrap_or_default()
    }
}
