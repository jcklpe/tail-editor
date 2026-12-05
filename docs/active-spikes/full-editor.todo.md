---
attention: live
tags: [editor, store, media, mcp, blocks]
---
# Full editor and CMS readiness: to-do
Concept: [full-editor.md](full-editor.md).

## Background
`editor-first-slice` proved the store, CLI, Tauri shell, ProseMirror-per-block canvas, document-wide undo, and cross-block selection. This spike finishes the remaining editor, media, MCP, and canvas features needed for full authoring and the `my-website` WordPress replacement.

## To Do
- [ ] All block editors & creation: `pullquote`, `quote.citation`, `embed` (with preview), `video`, `gallery`/`megaGallery` (add/remove/reorder images, caption, columns/crop), `columns`/`column`, `group` (with `my-website` `is-style-*` presets), `mediaText`, and `footnotes` + `footnoteRef` + `inlineImage`.
- [ ] Rich-text floating bubble toolbar (`strong`, `em`, `underline`, `s`, `code`, `kbd`, `sup`, `sub`, `highlight`, `link`, `footnoteRef`, `inlineImage`) and complete Inspector fields (`image.href`, `style.width`, `heading.anchor`, `gallery.columns`, `mediaText.mediaWidth`, `column.width`, block convert/duplicate).
- [ ] Document metadata panel (`kind`, `slug`, `date`, `excerpt`, `featured`, custom page/post/case-study metadata) and sidebar search/filter/duplicate/delete.
- [ ] Local media upload/drag-drop/paste in UI + media serving in `dev-backend.ts` and Tauri (`tailless-media://`).
- [ ] Editor ergonomics & canvas parity: rich HTML/Markdown multi-block paste, `+` insert trigger & `⠿` block menu, Find & Replace (`⌘F`), Document Outline panel, float/panel canvas CSS parity, and Tauri build/bundle config check.

## Ready for Human QA

## Done
- Store & CLI: recursive `list_documents`, `delete_document`, `duplicate_document`, local media pipeline (`import_media`, pure-Rust PNG/JPEG/GIF/WebP dimension probe, relative `media/...` resolution), and CLI subcommands + integration tests. 2026-12-05: implemented in `tailless-store` (`src/media.rs`, `src/lib.rs`) and `tailless-cli`, plus `dev-backend.ts`, `backend.ts`, and `app/src-tauri` (`tailless-media://` protocol); 14 store tests + 1 CLI test + 2 Tauri tests pass cleanly with clippy `-D warnings`.
- `crates/tailless-mcp`: stdio MCP server wrapping `tailless-store` (`list_documents`, `read_document`, `outline_document`, `show_node`, `validate_document`, `apply_ops`, `create_document`, `rename_document`, `duplicate_document`, `delete_document`, `import_media`) with tests. 2026-12-05: added `crates/tailless-mcp` with JSON-RPC 2.0 stdio transport and integration test (`mcp_stdio_lifecycle_and_tools`).
