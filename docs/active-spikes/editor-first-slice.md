---
attention: live
tags: [editor, store, cli, tauri]
---
# Editor first slice
The first working version of tailless: a content store with one validated write path, a CLI agents can use, and a desktop block editor that opens real content graphs, edits them and saves through the same path. Scope and requirements come from the [brief](../brief.md); this doc records how this spike interprets them.

## Goals
- Open a content graph file (the format converted from the author's WordPress site) and show its blocks as a tree you can select and reorder.
- Edit text in paragraph, heading and list-item blocks, each hosting its own ProseMirror instance, and save through the store.
- Notion-like typing basics: Enter splits a text block, Backspace at the start merges with the previous one.
- Block settings in a sidebar (alignment and other `style` values) written as store operations.
- Image blocks with left/right float alignment that wrap the following text in the canvas, as on the site.
- Agents edit the same file through the CLI; the open editor picks up the change without losing the document.
- The website's preview updates when the editor saves (my-website's `/dev/content-graph` reads the same JSON with hot reload).

- Second pass, after the first version ran: close the most visible gaps against Notion and Gutenberg (inserting and converting blocks, undo across blocks, links, title, image captions, list nesting, new documents), still within one validated write path.

## Non-goals for this slice
- Multiplayer or sync.
- A media library or image upload; assets stay remote URLs from the source site.
- Every node type editable. Non-text blocks render read-only previews; they can still be selected, moved, deleted and given settings.
- Packaging and signed builds.
- Replacing WordPress in my-website; that is the site's own decision.

## Decisions
User decisions (from the founding conversation):
- A true block editor (Notion plus Gutenberg), not a rich-text editor with embeds. Image floats are a hard requirement.
- Tauri with a Vue UI and a Rust backend. GPUI is out for now.
- Structured JSON storage; files are fine. Agents must have full edit access.
- Decoupled: the editor is its own client, not something hosted by the website's dev server.
- Local only; multiplayer later.
- Keep node types small and generic; every block addressable.

Agent proposals adopted for this slice (revisit freely):
- **Format:** the content-graph JSON from the WordPress trial (`content-graph/0.1`), documented in [content-graph.md](../content-graph.md). One file per document: `doc` (metadata and top-level child IDs), `nodes` (flat map by ID with `parent`/`children`), `assets`.
- **Store crate (`crates/tailless-store`):** loads, validates and saves graphs, and applies a small set of operations (`setInline`, `setFields`, `insert`, `move`, `delete`, plus `setType`, `setDoc` and `setAsset` added in the second pass). Every operation batch is validated as a whole before an atomic write (temp file plus rename). Revisions are content hashes; writes must name the revision they are based on.
- **CLI (`tailless`):** `validate`, `outline`, `show`, `apply` (operation JSON from a file or stdin) and `revision`. This is the agent interface for now; an MCP server can wrap the same library later.
- **App (`app/`):** Vite + Vue 3 frontend, Tauri 2 backend that depends on the store crate. Tauri commands: list documents in a folder, open a document, apply operations. A file watcher emits an event when a document changes on disk so the editor can reload.
- **Text editing:** one ProseMirror `EditorView` per text block with a schema covering the graph's marks (strong, em, code, link, sup, sub, s, underline, highlight, kbd) and its inline nodes (footnote references, inline images). Spans convert to and from ProseMirror documents losslessly for those types.
- **Undo:** document-wide, as store operations computed by diffing the graph before and after each save.
- **Inserting and converting blocks:** a `/` menu and markdown shortcuts; conversions keep the block's ID where the node survives.
- **Selecting across blocks:** whole blocks, as in Notion, rather than a text selection that starts and ends partway through two blocks. A range is always a run of siblings; when its ends sit at different depths it widens to the blocks that contain them. Each block keeps its own ProseMirror editor, so partial cross-block text selection would need a single editor for the whole document; that stays open.
- **Clipboard:** copying blocks writes three forms at once: the blocks as graph JSON (`application/x-tailless-blocks+json`), which pastes back as the same structure with new IDs, plus Markdown as plain text and HTML for other apps. A paste into another document brings the images' assets along and turns footnote references whose notes are missing into their plain labels, so the result always validates.
- **Saving:** every change is applied to the on-screen graph at once with a local copy of the operations, then sent to the store in one ordered queue (text after a 400 ms debounce; structural changes carry any pending text first). The store's result replaces the on-screen graph once nothing else is waiting. The editor adopts the revision each write returns. On a conflict the batch is retried once against the latest revision; a failed write reloads the document from disk.

## Open questions
- How the editor and an agent should merge concurrent edits to the same block, beyond reloading on conflict.
- Whether node IDs stay content-derived (readable, set at creation) or gain a separate stable key once text changes make the readable ID stale. Current rule: IDs never change after creation, even if text changes.
- Whether saves should write `nodes` in reading order. Undo puts a restored node at the end of the map, so a delete then undo leaves the same content in a different byte order, which shows up as a diff in a git-tracked content folder. Writing nodes in reading order would make files byte-stable, but 12 of the 25 fixtures are not in that order and would be reformatted once on their next save.
- Whether to support text selections that start and end partway through different blocks (Gutenberg does). Whole-block ranges cover select, delete, copy and move; partial ranges would need one ProseMirror editor for the whole document instead of one per block.
- Where real content lives long-term: inside my-website, or its own content repo that sites read.

## Related
- my-website's content-graph trial (`apps/frontend/assets/content-graph-trial/` and `pages/dev/content-graph.vue` in that repository) produced the format and the 25 real graphs in `fixtures/`. Those files are not committed in my-website yet.
