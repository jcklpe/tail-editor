# Content graph format
The stored format for tailless content, schema `content-graph/0.1`. One JSON file per document. It is structured data all the way down: blocks are nodes, inline text is spans with marks, and nothing is stored as HTML. The `tailless-store` crate is the reference implementation; when this document and the crate disagree, fix whichever is wrong.

## File shape
```json
{
  "doc": { "schema": "content-graph/0.1", "id": "post-my-slug", "kind": "post", "slug": "my-slug", "title": "…", "children": ["heading-intro", "p-first-words"] },
  "nodes": { "heading-intro": { "id": "heading-intro", "type": "heading", "level": 2, "inline": [{ "text": "Intro" }] } },
  "assets": { "asset-photo": { "id": "asset-photo", "src": "https://…/photo.jpg", "alt": "…" } }
}
```
- `doc`: document metadata (`id`, `kind` such as `post` or `caseStudy`, `slug`, `title`, optional `excerpt`, `date`, `featured` asset ID) and `children`, the ordered top-level node IDs.
- `nodes`: a flat map from node ID to node. Nesting is expressed with `children` (ordered child IDs) and `parent` (the parent's ID; absent at top level).
- `assets`: media referenced by nodes (`src`, `alt`, optional `width`, `height`, `kind` such as `video`, and `wpId` from the WordPress import).
- Any other top-level field (the WordPress converter writes a `report`) is carried through saves unchanged.

## Node IDs
IDs are readable and derived from content when a node is created: a type prefix plus the first words of its text, for example `heading-starting-small` or `group-impact-panel-impact`, with `-2`, `-3` suffixes for duplicates. An ID never changes after creation, even when the text does, so references from agents, other documents and art-direction notes stay valid.

## Node types
Every node has `id` and `type`. Presentation lives in an optional `style` object (for example `align`, `className`, `columns`, `width`) and is passed through to renderers without a fixed schema.

| Type | Content fields | Children |
| --- | --- | --- |
| `paragraph` | `inline` | none |
| `heading` | `level` (1–6), `inline`, optional `anchor` | none |
| `list` | `ordered` | `listItem` |
| `listItem` | `inline` | nested `list` |
| `quote` | optional `citation` (spans) | blocks |
| `pullquote` | `inline`, optional `citation` | none |
| `image` | `asset`, optional `caption` (spans), `href` | none |
| `gallery`, `megaGallery` | optional `caption` | `image` |
| `group` | none | blocks |
| `columns` | none | `column` |
| `column` | none | blocks |
| `mediaText` | `asset` | blocks |
| `code` | `text`, optional `language` | none |
| `embed` | `url`, optional `provider`, `kind` | none |
| `video` | `asset` | none |
| `separator` | none | none |
| `footnotes` | optional `notes`: list of `{ id, inline }` (legacy compact form) | `footnote` |
| `footnote` | none (optional `notes` entry migrated on expansion) | blocks |
| `raw` | `blockName`, `attrs`, `html` (import fallback only) | none |

Image alignment is `style.align` (`left`, `right`, `center`, `wide`, `full`); renderers float `left` and `right` images so that the following blocks wrap around them.

## Spans
`inline`, `caption`, `citation` and footnote `inline` are lists of spans:
- Text: `{ "text": "…", "marks": ["strong", "em"], "href": "https://…" }`. `marks` and `href` are optional. Known marks: `strong`, `em`, `code`, `sup`, `sub`, `s`, `underline`, `kbd`, and `highlight` or `highlight:<class>`. A `\n` in text is a line break.
- Footnote reference: `{ "type": "footnoteRef", "note": "<note id>", "label": "1" }`.
- Inline image: `{ "type": "inlineImage", "asset": "<asset id>" }`.

## Validation
A graph is valid when:
- `doc.schema` is `content-graph/0.1`;
- every node's map key equals its `id` and its `type` is known;
- every ID in `doc.children` and in each node's `children` exists, appears exactly once in the whole tree, and points back with a matching `parent` (top-level nodes have no `parent`);
- every node is reachable from `doc.children`;
- every `asset` reference (on nodes, inline images and `doc.featured`) exists in `assets`;
- spans are well formed and footnote references name an existing note when the document has a footnotes node.

## Operations
All changes go through operations applied by the store. A batch of operations is applied in order to a copy of the graph; if the result fails validation, nothing is written.

| Operation | Fields | Effect |
| --- | --- | --- |
| `setInline` | `node`, `inline` | Replaces a node's spans. |
| `setFields` | `node`, `fields` | Merges fields into a node; a `null` value removes the field. `id`, `type`, `parent` and `children` cannot be set this way. |
| `insert` | `node` (a full node, without `parent`), `parent` (or `null` for top level), `index` | Adds a new leaf node at a position. |
| `move` | `node`, `parent`, `index` | Moves a node (with its subtree) to a new position. |
| `delete` | `node` | Removes a node and its subtree. |
| `setType` | `node`, `type` | Changes a node's type in place, keeping its ID, fields and position. A node with children cannot become a leaf type. Pair it with `setFields` for fields the new type needs, such as a heading's `level`. |
| `setDoc` | `fields` | Merges fields into the document's metadata (`title`, `slug`, `kind`, `excerpt` and so on); a `null` value removes the field. `schema`, `id` and `children` cannot be set this way. |
| `setAsset` | `id`, `asset` (fields with at least `src`, or `null`) | Adds or replaces an asset; `null` removes it. Removing an asset that is still referenced fails validation. |

Every write names the revision it was based on (a hash of the file contents). If the file changed since then, the write fails with a conflict and the caller reloads.
