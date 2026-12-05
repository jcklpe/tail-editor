---
attention: live
tags: [editor, store, media, mcp, blocks]
---
# Full editor and CMS readiness
Continues from: docs/active-spikes/editor-first-slice.md

Closes the gaps beyond the first slice so `tailless` is a complete local-first block editor and content store capable of authoring every node type and replacing WordPress for `my-website`.

## Goals
- Complete block-level and inline-mark editing across every `content-graph/0.1` node type (`pullquote`, `quote.citation`, `embed`, `video`, `gallery`, `megaGallery`, `columns`/`column`, `group`, `mediaText`, `footnotes`, `footnoteRef`, `inlineImage`) and every mark (`s`, `kbd`, `sup`, `sub`, `highlight`) via a floating selection toolbar and Inspector controls.
- Full document metadata editing (`kind`, `slug`, `date`, `excerpt`, `featured` asset, and site/page/case-study metadata) plus sidebar search, filter, duplicate and delete.
- Local media pipeline in `tailless-store` (deduped SHA-256 import into `<content-dir>/media/`, pure-Rust image dimension probing, serving in browser dev and desktop Tauri).
- Rich external HTML/Markdown paste, canvas `+` insert trigger and `⠿` action menu, in-document Find & Replace (`⌘F`), Document Outline panel, and `my-website` style/float canvas parity.
- `tailless-mcp` stdio MCP server wrapping `tailless-store`, plus recursive subfolder listing so structured content directories (`posts/`, `case-studies/`, `pages/`) open as one workspace.
- Tauri packaging/bundle verification (`tauri.conf.json` and production build checks).

## Decisions
- **Subfolder content layout**: `tailless-store::list_documents` scans `.json` files recursively under a content folder (skipping `media/`, hidden dirs, and `node_modules/`), so structured directories like `my-website/content/` (`posts/`, `case-studies/`, `pages/`) open cleanly alongside flat fixture folders.
- **Local media storage**: Imported media files live in `<content-dir>/media/<slug>-<short-hash>.<ext>` and are referenced by relative `media/<filename>` paths in `assets[*].src`. Both `tailless` (dev server and Tauri `tailless-media://` protocol) and `my-website` resolve relative `media/...` paths cleanly.
- **Pure-Rust image probing**: PNG, JPEG, GIF, and WebP dimensions are parsed directly from file headers in `tailless-store` without adding external image-decoding dependencies.
- **MCP transport**: `crates/tailless-mcp` implements JSON-RPC 2.0 stdio MCP directly over `tailless-store`, mirroring the CLI's validated single write path.
