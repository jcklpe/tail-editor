---
attention: live
tags: [editor, store, cli, tauri]
---
# Editor first slice: to-do
Concept: [editor-first-slice.md](editor-first-slice.md).

## Background
The format and the sample content come from my-website's WordPress-to-graph trial, which matched WordPress's own output on all 196 USCIS blocks. This spike turns that format into an editable store.

## General principles
- Every content write goes through `tailless-store` operations. No direct file writes from the UI.
- Verify behaviour in the running app before marking UI work done.
- Keep node types as they are in the fixtures; add types only for real content.

## Current State Overview
The first slice works end to end in the browser dev build against a copy of the fixtures: typing, split, merge, reorder, delete, alignment and class settings all save through `tailless-store`, and a CLI edit shows up in the open document. The desktop app builds and opens its window; its native commands and file watcher have not been checked by eye yet. Nothing is committed.

## To Do
- [ ] Check the desktop app by eye: open a folder through the native picker, edit, and confirm a CLI `apply` appears live (the Tauri watcher, not the browser poll).
- [ ] Install clippy and run `cargo clippy --workspace -- -D warnings`; fix any findings.
- [ ] Text selection across blocks (select and delete or copy across paragraphs). Not started; each block is its own editor today.
- [ ] Insert other block types (image, heading, list) from the editor; only paragraphs can be added now.
- [ ] Assets: images point at the old CMS's remote URLs. Decide on local asset storage before deploy work.

## Ready for human visual QA
- Run `VITE_TAILLESS_CONTENT_DIR=<copy of fixtures> npm --prefix app run desktop` and open the USCIS case study. Check typing, Enter/Backspace across blocks, ⌘⇧↑/↓, dragging, and a left-floated image wrapping the following text.
- Check alignment wide/full on an image does not cause horizontal scroll.

## Done
- 2026-12-04: Fixtures copied (25 documents) and reformatted canonically; `docs/content-graph.md` written.
- 2026-12-04: `tailless-store` with types, validation, operations, revisions and atomic save; 5 tests pass, including every fixture round-tripping.
- 2026-12-04: `tailless` CLI: validate, outline, show, read, revision, apply, format.
- 2026-12-04: App scaffold (Vite + Vue + Tauri 2) in the Cargo workspace; Tauri commands for list/read/apply and a `document-changed` watcher event; a dev-only Vite endpoint uses the CLI so the browser build shares the write path.
- 2026-12-04: Spans ⇄ ProseMirror conversion, round-trip tested over every span list in the fixtures.
- 2026-12-04: Block canvas, per-block text editors with debounced saves, split and merge, keyboard and drag reordering, delete, inspector with ID/alignment/class/heading level/code language. Verified in the browser: saves land on disk, merge keeps text and cursor, left float wraps the next paragraph, a CLI edit appears live.
- 2026-12-04: README with setup, run, agent CLI, validation and collaborator prompts.
