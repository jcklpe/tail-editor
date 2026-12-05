---
attention: live
tags: [editor, store, cli, tauri]
---
# Editor first slice: to-do
Concept: [editor-first-slice.md](editor-first-slice.md).

## Background
The format and the sample content come from my-website's WordPress-to-graph trial, which matched WordPress's own output on all 196 USCIS blocks. This spike turns that format into an editable store.

## Project organization
- `crates/tailless-store`: format types, validation, operations, revisions, atomic save. Tests in `tests/store.rs`.
- `crates/tailless-cli`: the `tailless` binary.
- `app/src`: editor state and actions (`editor.ts`), backend bridge (`backend.ts`), spans ⇄ ProseMirror (`spans.ts`), components (`BlockItem`, `TextBlock`, `Inspector`). `app/dev-backend.ts` is the dev-only browser bridge to the CLI.
- `app/src-tauri`: Tauri commands and the file watcher.
- `fixtures/`: sample content; edit a copy, never the fixtures, when running the editor.

## General principles
- Every content write goes through `tailless-store` operations. No direct file writes from the UI.
- Verify behaviour in the running app before marking UI work done.
- Keep node types as they are in the fixtures; add types only for real content.

## Validation
- `cargo test --workspace`
- `cargo clippy --workspace -- -D warnings`
- `npm --prefix app run check`
- Browser check: `VITE_TAILLESS_CONTENT_DIR=<copy of fixtures> npm --prefix app run dev`, then open http://127.0.0.1:1420.

## Current State Overview
Everything planned for the slice is implemented and committed, and the second pass (Notion and Gutenberg gaps) is under way. The browser dev build was checked by driving it against a copy of the fixtures: edits save through `tailless-store` and a CLI edit appears in the open document. The desktop app builds and opens its window, but its contents could not be captured from the agent's environment, so the Tauri commands and watcher are waiting on human QA.

## To Do
- [ ] Text selection across blocks (select, delete or copy across paragraphs). Each block is its own editor today.
- [ ] Select a range of blocks: drag from one block into another, Shift-click, Shift-↑/↓ from a selected block or from the first or last line of a text block, and ⌘A a second time inside a block.
- [ ] Delete, cut and copy a selected range; copy writes plain text and HTML.
- [ ] Paste several paragraphs into a text block as separate blocks.
- [ ] Check the desktop app from here as far as the environment allows, so human QA is left with feel rather than basic function.

## Ready for Human QA
- Tauri commands: list documents, open, apply operations; file watcher event. Implemented and built; not seen working. Run `VITE_TAILLESS_CONTENT_DIR=<copy of fixtures> npm --prefix app run desktop`, pick a folder with the sidebar's folder button (native dialog), open the USCIS case study, type, and confirm the file on disk changes. Then run a `tailless apply` on the same file and confirm the editor shows "Updated from disk" and the new text.
- Desktop feel: typing, Enter/Backspace across blocks, ⌘⇧↑/↓, dragging by the ⠿ handle, and a left-floated image wrapping the next paragraph, all in the desktop window rather than the browser.
- Alignment wide and full on an image: no horizontal scroll in the canvas.

## Done
- Copy fixtures from my-website's trial into `fixtures/`. 2026-12-04: 25 documents, reformatted canonically by `tailless format`. The converter came along as `prototypes/wp-to-graph/`.
- Write `docs/content-graph.md` (format and operations). 2026-12-04.
- `tailless-store`: types, load/save with revisions, validation, operations, tests against every fixture. 2026-12-04: 5 tests pass; every fixture validates and round-trips byte for byte. Revisions are the first 8 bytes of the file's sha256.
- `tailless` CLI: validate, outline, show, apply, revision. 2026-12-04: also `read` (revision plus graph, used by the browser bridge) and `format`.
- App scaffold: Vite + Vue + Tauri 2, workspace build. 2026-12-04: the Tauri crate is a workspace member; `cargo test --workspace` builds it.
- Spans ⇄ ProseMirror conversion with round-trip tests over all fixture text. 2026-12-04: over 1000 span lists round-trip.
- Block canvas: tree rendering, selection, move up/down and drag reorder, delete. 2026-12-04: checked in the browser build; USCIS renders 196 blocks.
- Text blocks: per-block ProseMirror, debounced saves, Enter split, Backspace merge. 2026-12-04: checked in the browser build; typing plus Enter saved a new block to disk.
- Sidebar: node ID, type, style fields (align, className) editing. 2026-12-04: also heading level and code language, move/add/delete buttons and the stored node's JSON.
- Image block with float alignment wrapping following blocks. 2026-12-04: checked in the browser build; with a left float the next paragraph's text starts right of the image. Block wrappers must not create a block formatting context or the wrap breaks.
- External change: CLI edit appears in the open editor. 2026-12-04: checked in the browser build, which polls the revision; the desktop watcher is in Ready for Human QA.
- README run instructions; validation passes. 2026-12-04: README covers setup, running, the agent CLI and collaborator prompts. Tests and the frontend check pass; clippy was not run (To Do).
- Added: Backspace merge lost the merged text. A store-level "last sent" echo check treated the merged spans as an echo of local typing, so the view never refreshed and the next keystroke overwrote it. Fixed with per-block tracking of the span lists each editor emitted itself. Retested in the browser: text and cursor kept.
- Added: conflict handling retries the batch once against the latest revision instead of reloading, so an agent's edit elsewhere in the document does not discard local typing.
- Added: wide alignment margin reduced from -6rem to -3rem to stay inside the canvas padding; status-bar notes clear after 4 seconds.
- Added: work was committed only at the end of the slice, in five commits, rather than at each checkpoint. The store commit's message says the crate builds alone at that commit; it does not, because the workspace lists members added in the next commits.
- Install clippy and run `cargo clippy --workspace -- -D warnings`; fix findings. 2026-12-04: one finding, in footnote-reference validation (`unwrap` after an `is_none` check), rewritten as a match. Clean on the workspace and with `--all-targets`; tests still pass.
- Added: store operations `setType` (change a block's type in place, keeping its ID) and `setDoc` (document title and metadata). 2026-12-04: needed by type conversion and title editing; 2 new tests, documented in `docs/content-graph.md`.
- Document-level undo and redo (⌘Z, ⇧⌘Z) covering every change, structural ones included, instead of per-block text history. 2026-12-04: each saved batch records the operations that restore the graph before it, worked out by diffing the graph before and after (`app/src/history.ts`), so undo goes through the store like any edit and leaves other blocks (an agent's changes) alone. Typing in one block within 1.5 s merges into one step. ProseMirror's history plugin was removed. Tests apply edits, undo and redo with the real CLI and compare graphs. Checked in the browser: typing then ⌘Z restored the original revision; deleting a block then ⌘Z put it back in place. A restored node is appended to the file's node map, so the file bytes can differ while the document is identical.
- Added: store operation `setAsset` (add, replace or remove an asset), so images can be inserted from the editor. 2026-12-04: undo covers assets too; store and undo tests added.
- Insert other block types (heading, image, list) from the editor; only paragraphs can be added now. 2026-12-04: done through the slash menu and markdown shortcuts below.
- Slash menu: typing `/` in a text block opens a filterable menu that turns the block into, or inserts, a paragraph, heading 1-3, bulleted or numbered list, quote, code, separator or image (by URL). 2026-12-04: an empty block becomes the chosen kind; a block with text keeps it and the new block goes after it. Conversions keep the block's ID where the node survives (`app/src/blocks.ts`). Image inserts an empty image block; entering its URL is part of the image-editing item. Checked in the browser with real keystrokes.
- Markdown shortcuts at the start of a paragraph: `# `, `## `, `### `, `- `, `* `, `1. `, `> `. 2026-12-04: also ```` ``` ```` for code and `---` for a separator; a paragraph under a matching list joins it. Checked in the browser: heading, two-item list, Enter twice to leave the list, `> ` quote; the file on disk matched the screen, and ⌘Z undid a conversion.
- Added: edits show at once. The first browser run of the shortcuts put fast typing into the wrong blocks, because the screen only changed after the store saved. Operations are now applied to the on-screen graph first (`applyLocal` in `app/src/graph.ts`, tested against the store) and the store's result is adopted when nothing else is waiting, with unsent typing laid on top. Two bugs found on the way: the local insert shared its child list with the operation, so the store received an insert with children; and adopting the store's graph wiped text still being typed.
- Added: Enter in an empty list item ends the list; Backspace at the start of a heading or list item turns it into a paragraph first, as in Notion.
- Added: the browser build's file poll no longer reports the editor's own saves as "Updated from disk".
- Links: ⌘K adds, edits or removes a link on the selected text. 2026-12-04: with the cursor inside a link, ⌘K edits that link; an empty address removes it. Checked in the browser: the span saved with its `href`. A link split by other marks (part bold) is only edited in the segment the cursor is in.
- Editable document title. 2026-12-04: edited in place, saved with `setDoc` on blur or Enter (Enter then moves into the first text block); the sidebar list follows. Checked in the browser and on disk.
- Image editing: caption in the canvas, alt text and source in the inspector. 2026-12-04: an image block without a picture shows a URL field; the URL becomes a new asset (`setAsset`) referenced by the block. Captions are a small rich-text field under the image (`SpanField.vue`), shown when the image is selected or already has one. Checked in the browser: `/image`, URL, caption and alt text all saved to disk.
- Added: Enter in the slash menu also reached the app's block shortcuts after the block had become an image, so it inserted a paragraph after the image. Block shortcuts now ignore keys a text block already handled.
- Added: development builds expose the live editor state as `window.tailless` for debugging in the browser console.
- List indentation: Tab and Shift-Tab on list items. 2026-12-04: Tab moves the item into a nested list under the item above (created when missing, same ordering); Shift-Tab moves it out to just after its parent item and removes an emptied nested list. The cursor stays where it was. Checked in the browser. Items below an outdented item stay in the nested list (Notion would carry them along).
- New document from the sidebar. 2026-12-04: `tailless-store::create` writes a new file named after the title with one empty paragraph, never overwriting (a taken name gets `-2`, `-3`…); exposed as `tailless new <dir> --title … --kind …`, a Tauri command and the browser bridge. The sidebar's "+ New document" opens it with the title selected. Checked in the browser and on disk. The file name and slug keep the first title (`untitled`); renaming files is left for later.
- Check the goal "the website's preview updates when the editor saves": point the editor at my-website's trial folder and watch `/dev/content-graph`. Not attempted; those trial files are not committed in my-website yet. 2026-12-04: done. With the site's dev server on port 3001 and the editor's folder set to my-website's `apps/frontend/assets/content-graph-trial/` (backed up first), typing in the USCIS case study's first paragraph appeared on `/dev/content-graph` through hot reload, without a page reload; undo removed it there too. The trial files were then restored byte for byte from the backup, since the editor's first save rewrites them in canonical formatting. This check found the two problems below.
- Added: saving dropped top-level fields the store does not know. The trial files carry the converter's `report`; the first editor save removed it. `Graph` now keeps unknown top-level fields (`extra`), and the editor's local apply keeps them too. Test `unknown_top_level_fields_survive_a_save`; `docs/content-graph.md` says so.
- Added: ⌘Z could corrupt a paragraph. In the browser used for checks, ⌘Z ran the document-wide undo and then the browser's own undo as well, which edited the text under ProseMirror and lost words that had never been typed ("systems  is presented"). The desktop app's Edit menu would reach the browser's undo the same way. Browser `historyUndo`/`historyRedo` input is now cancelled where possible and turned into the document-wide undo; where it cannot be cancelled, text editors discard the change it made and redraw (`changedByBrowserHistory`, `redrawEditor` in `editor.ts`). Checked: type, ⌘Z, file identical to the original fixture; ⇧⌘Z brings the typing back.
