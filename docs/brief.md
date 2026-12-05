# Brief
Build a first working version of a native, local-first block editor for structured content: roughly a mix of Notion and Gutenberg, running as a desktop app, saving every block as a node of structured data that agents can also read and edit. The first real consumer is the author's personal website (the my-website repository, a Nuxt frontend currently fed by headless WordPress).

This is the founding brief: the durable statement of what tailless is for and the requirements it must meet. Active work lives in the spike docs linked from [TODO.md](../TODO.md).

## Why
- WordPress stores body content as an HTML dump with block comments. Content cannot be addressed, remixed or recomposed below the page level.
- WordPress in a browser plus a Docker stack is slow and heavy for one person working locally.
- Art direction happens with agents, so agents need first-class, validated access to the same content the author edits.
- Building the editor is itself a goal: the author wants to build and learn, not only ship pages.

## Shape
- **Headless and tailless.** The content store (schema, files, a validation/write library) is the CMS. The editor app, agents, a CLI and the website build are all separate clients of it. Nothing is coupled for convenience; the editor does not live inside the website's dev server.
- **Storage.** Structured JSON (a content graph: typed nodes with stable, readable IDs; inline text as spans with marks, not HTML). Files in git are the default because they give history, diffs and plain-file agent access; a database is acceptable if it is clearly better. Speed matters more than purity.
- **One write path.** The editor and agents change content through the same schema-validated library, so the stored data is always valid no matter who edited it (the pattern Seldon uses for its GUI and MCP edits). The editor watches the store and reloads when an agent changes something.
- **Preview.** The website's own dev server (Nuxt, hot reload) reads the same files and acts as the live preview. Deploy stays as it is today: static generation to a CDN.
- **Local only for now.** Multiplayer/live collaboration is attractive later and out of scope now. Do not design for it beyond stable node IDs.

## Editor requirements
- A real block editor, not a rich-text editor with embeds. Blocks are top-level objects: select, move, duplicate, delete, and edit their settings in a sidebar, as in Gutenberg. Notion-like ease of typing and slash insertion is welcome.
- Architecture: a block tree where each text block (paragraph, heading, list item) hosts its own small rich-text engine (ProseMirror or Lexical instance, or similar). Build the block layer; borrow the text-editing engine, since input methods, paste and undo are where the hard bugs live. Text selection across blocks must work at least as well as current Gutenberg.
- **Reading order and image floats.** The editor shows content in reading order and keeps related blocks together as editable entries. Left and right image floats show how prose wraps. Publishing clients interpret the stored layout and style metadata.
- Room for the author's own features and for leaving out Gutenberg features they don't use.
- Keep the type system small and generic. Every block is an addressable node, but avoid Drupal-style ontology sprawl: few node types, presentation in a loose `style` bag, new types only when real content needs them.

## Technology
- Tauri app with a Vue UI in the webview (Vue matches the website's components; Tauri + Vue felt snappy in the author's earlier agentic-wiki experiment). Rust handles files, change watching, the image pipeline and the agent-facing interface (CLI and/or MCP). Fully native UI (GPUI) is ruled out for now because it would mean writing a rich-text editor from scratch.

## Starting material
The website repo has a working trial of the content graph, uncommitted at the time of writing:
- my-website's `apps/frontend/assets/content-graph-trial/*.json`: all 25 site entries (20 posts, 5 case studies) as graphs, converted from WordPress `parse_blocks` output. 18 node types covered everything with no raw-HTML fallbacks.
- my-website's `apps/frontend/assets/content-graph-trial/compile.ts`: compiles a graph back to the block list the site's existing renderer consumes. On the USCIS case study all 196 blocks matched WordPress's own output on text, tags, classes and images.
- my-website's `apps/frontend/pages/dev/content-graph.vue`: renders any graph through the site's components, shows the node outline, and composes a page from nodes picked across entries by ID.
- [prototypes/wp-to-graph/](../prototypes/wp-to-graph/): the trial's export and conversion scripts. `dump.php` runs inside the WordPress container (`wp eval-file`) and writes posts with their `parse_blocks` trees and footnotes as JSON; `convert.mjs <export.json> <out-dir>` turns that into graphs. It needs `jsdom`, and it currently loads it from a temporary scratch project path, so point that `createRequire` at a real install before running it.

## First slice
1. Tauri + Vue app opens a graph JSON file and shows its blocks as a selectable, reorderable list.
2. Paragraph and heading blocks are editable, each with its own text engine; saving writes back to the file through the shared write library.
3. The website renders from the files, so a save shows up in the Nuxt preview.
4. An agent's edit to the same file (via the library or CLI) appears in the open editor.
5. Image block with float alignment, rendered with real wrapping in the canvas.

## References
- Seldon (component engine; one validated reducer for GUI and agent edits): https://github.com/SeldonDigital/seldon
- Portable Text (structured rich-text spec): https://portabletext.org
- BlockNote (Notion-style block editor on ProseMirror; good feel to borrow from): https://www.blocknotejs.org
- Gutenberg (block editor model being reimagined): https://github.com/WordPress/gutenberg
- Payload CMS was tried locally and rejected as the authoring surface: its Lexical editor felt dated next to Gutenberg, though its sections/page-builder model was reasonable.
