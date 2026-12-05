---
attention: live
tags: [editor, store, media, mcp, blocks]
---
# Full editor and CMS readiness: to-do
Concept: [full-editor.md](full-editor.md).

## Background
`editor-first-slice` proved the store, CLI, Tauri shell, ProseMirror-per-block canvas, document-wide undo, and cross-block selection. This spike finishes the remaining editor, media, MCP, and canvas features needed for full authoring and the `my-website` WordPress replacement.

## To Do

## Ready for Human QA
- Visual and keyboard feel in the running app (`runtailless` or `runtailless --browser`): floating bubble toolbar marks (`s`, `kbd`, `sup`, `sub`, `highlight`, `footnote`, `inlineImage`), `pullquote`/`quote`/`embed`/`video`/`gallery`/`columns`/`group`/`mediaText`/`footnotes` editing, Inspector fields and `my-website` `is-style-*` previews, `⌘F` Find & Replace, Document tab metadata, Outline panel, and drag-dropping/uploading a local image or video file into `<dir>/media/`.

## Done
- Store & CLI: recursive `list_documents`, `delete_document`, `duplicate_document`, local media pipeline (`import_media`, pure-Rust PNG/JPEG/GIF/WebP dimension probe, relative `media/...` resolution), and CLI subcommands + integration tests. 2026-12-05: implemented in `tailless-store` (`src/media.rs`, `src/lib.rs`) and `tailless-cli`, plus `dev-backend.ts`, `backend.ts`, and `app/src-tauri` (`tailless-media://` protocol); 14 store tests + 1 CLI test + 2 Tauri tests pass cleanly with clippy `-D warnings`.
- `crates/tailless-mcp`: stdio MCP server wrapping `tailless-store` (`list_documents`, `read_document`, `outline_document`, `show_node`, `validate_document`, `apply_ops`, `create_document`, `rename_document`, `duplicate_document`, `delete_document`, `import_media`) with tests. 2026-12-05: added `crates/tailless-mcp` with JSON-RPC 2.0 stdio transport and integration test (`mcp_stdio_lifecycle_and_tools`).
- All block editors & creation: `pullquote`, `quote.citation`, `embed` (with preview), `video`, `gallery`/`megaGallery` (add/remove/reorder images, caption, columns/crop), `columns`/`column`, `group` (with `my-website` `is-style-*` presets), `mediaText`, and `footnotes` + `footnoteRef` + `inlineImage`. 2026-12-05: implemented across `graph.ts`, `blocks.ts`, `editor.ts`, `BlockItem.vue`, `TextBlock.vue`, and `SpanField.vue`; verified via `blocks-and-paste.test.ts` (9 block conversion tests validated against `tailless-cli`).
- Rich-text floating bubble toolbar (`strong`, `em`, `underline`, `s`, `code`, `kbd`, `sup`, `sub`, `highlight`, `link`, `footnoteRef`, `inlineImage`) and complete Inspector fields (`image.href`, `style.width`, `heading.anchor`, `gallery.columns`, `mediaText.mediaWidth`, `column.width`, block convert/duplicate). 2026-12-05: added `FormatToolbar.vue`, `BlockMenu.vue`, and expanded `Inspector.vue`.
- Document metadata panel (`kind`, `slug`, `date`, `excerpt`, `featured`, custom page/post/case-study metadata) and sidebar search/filter/duplicate/delete. 2026-12-05: added `DocSettings.vue` and updated `App.vue` sidebar + `editor.ts`.
- Local media upload/drag-drop/paste in UI + media serving in `dev-backend.ts` and Tauri (`tailless-media://`). 2026-12-05: wired `uploadMediaFile` and `mediaSrc` across `BlockItem.vue`, `TextBlock.vue`, `FormatToolbar.vue`, `Inspector.vue`, and `DocSettings.vue`; verified `/api/list`, `/api/import-media`, and `/` in live Vite dev server.
- Editor ergonomics & canvas parity: rich HTML/Markdown multi-block paste, `+` insert trigger & `⠿` block menu, Find & Replace (`⌘F`), Document Outline panel, float/panel canvas CSS parity, and Tauri build/bundle config check. 2026-12-05: added `paste.ts`, `FindBar.vue`, `OutlinePanel.vue`, updated `styles.css`, verified icons and `cargo check --release -p tailless-editor`, and added `blocks-and-paste.test.ts` (33 Vitest tests + `vue-tsc` + `vite build` pass).
