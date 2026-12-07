<p align="center">
  <img src="assets/tail-editor-logo.png" alt="the tail editor" width="720" />
</p>

# tail-editor
A local-first block editor and content store for a headless, *tailless* CMS: the website that renders the content is decoupled from the store, and so is the authoring app. The store is structured data all the way down, every block an addressable node, so people and agents can both edit and recompose it.

Content lives as one JSON file per document (the [content graph format](docs/content-graph.md)). Every change, from the editor or from an agent, goes through the same operations in `tailless-store`: validated as a batch, checked against the revision it was based on, and written atomically.

The project's website is built with [`tailless-website`](https://github.com/jcklpe/tailless-website) ([live site](https://jcklpe.github.io/tailless-website/)); direction is in the [brief](docs/brief.md), and current work is indexed in [TODO.md](TODO.md).

## Download & Install
Pre-built desktop downloads for macOS, Windows, and Linux are published on the [GitHub Releases](https://github.com/jcklpe/tail-editor/releases) page:

- **macOS (Apple Silicon) via Homebrew**:
  ```sh
  brew tap jcklpe/tail-editor
  brew trust jcklpe/tail-editor
  brew install --cask jcklpe/tail-editor/tail-editor
  ```
- **macOS (manual)**: download `tail-editor_<version>_aarch64.dmg` (or `.app.tar.gz`), open it, and drag `tail-editor.app` into **Applications**.
  - **First launch on macOS (unsigned / unnotarized build)**: macOS Gatekeeper marks downloaded unnotarized apps as quarantined and may warn *"tail-editor is damaged and can't be opened"*. Run once in Terminal after installing:
    ```sh
    xattr -cr /Applications/tail-editor.app
    ```
    (On some macOS versions, right-clicking `/Applications/tail-editor.app` → **Open** also works.)
- **Windows**: download the `.exe` or `.msi` installer.
- **Linux**: download the `.AppImage`, `.deb`, or `.rpm` package.

## Layout
- `app/`: the editor UI, Vue + ProseMirror in a Tauri 2 shell (`app/src-tauri`). Runs natively or in a browser for development.
- `scripts/try`: launch `tail-editor` against a sandbox copy of sample fixtures from sibling [`tailless-core`](https://github.com/jcklpe/tailless-core).
- `scripts/install-mac-launcher`: install a macOS `.app` launcher.
- `project-workflows/`: shared workflow skills, pinned as a submodule.

## Setup
Requires Rust (stable, edition 2024), Node 24.13 or newer with npm, and a sibling checkout of [`tailless-core`](https://github.com/jcklpe/tailless-core) (`../tailless-core`). On macOS, Xcode command line tools are required; `clippy` is needed for Rust linting (`rustup component add clippy`).

```sh
git clone --recurse-submodules https://github.com/jcklpe/tailless-core.git
git clone --recurse-submodules https://github.com/jcklpe/tail-editor.git
cd tail-editor
npm --prefix app install
```

## Run the editor
```sh
scripts/try              # desktop app on a sandbox copy of fixtures/
scripts/try --browser    # the same in a browser, at http://127.0.0.1:1420
scripts/try --fresh      # start the sandbox over from fixtures/
scripts/try --dir PATH   # your own folder of content graph files
```

The sandbox is a copy of `fixtures/` in the system temp folder: edits survive between runs and never touch the fixtures. The script installs the app's packages when they are missing and builds the CLI. The first desktop build takes a few minutes.

Underneath, it runs the app with the content folder in an environment variable:

```sh
VITE_TAILLESS_CONTENT_DIR=/path/to/content npm --prefix app run desktop
VITE_TAILLESS_CONTENT_DIR=/path/to/content npm --prefix app run dev   # browser; needs the CLI built
```

A folder given this way wins over the one remembered from last time; without it, the last folder picked in the sidebar opens, along with its last document. `VITE_TAILLESS_DOCUMENT=/path/to/content/some-doc.json` opens that document at start when none is remembered.

Keys: type in any text block; Enter splits, Backspace at the start merges into the previous block, arrows at a block's edge move between blocks. Esc selects the block you are in; with a block selected, arrows move the selection, Enter edits, Backspace deletes, Esc selects the parent. ⌘⇧↑/↓ moves the selected block. Drag the ⠿ handle to reorder. Drag from one block into another, Shift-click, or Shift-↑/↓ from a block's first or last line to select several blocks; a second ⌘A selects them all. Selected blocks can be deleted, copied, cut and moved together; copies paste back into tailless as the same blocks, and into other apps as Markdown or HTML. Pasting several lines of text makes one block per line. The right sidebar shows the node ID and its settings, including alignment (left and right float images).

## Edit content from an agent or script
```sh
tailless-cli list path/to/folder
tailless-cli validate path/to/doc.json
tailless-cli outline path/to/doc.json          # the block tree with IDs
tailless-cli show path/to/doc.json some-node    # one node and its subtree
tailless-cli revision path/to/doc.json
tailless-cli new path/to/folder --title "A title"   # a new document; prints its path
tailless-cli rename path/to/doc.json --slug "new name"   # renames the file; slug and ID follow
tailless-cli duplicate path/to/doc.json
tailless-cli delete path/to/doc.json
tailless-cli import-media path/to/folder path/to/image.png
echo '[{"op":"setInline","node":"some-node","inline":[{"text":"New text"}]}]' \
  | tailless-cli apply path/to/doc.json - --base <revision>
```

For MCP clients, build and run the stdio server `cargo run -q -p tailless-mcp` (`target/debug/tailless-mcp` after `cargo build -p tailless-mcp`).

The binary is `../tailless-core/target/debug/tailless-cli` after building `tailless-core`, or `cargo run -q -p tailless-cli -- <args>`. Operations and their rules are in [`tailless-spec/content-graph.md`](https://github.com/jcklpe/tailless-spec/blob/main/content-graph.md). An open editor picks up the change from disk.

## Validate
```sh
cargo test --workspace
cargo clippy --workspace -- -D warnings
npm --prefix app run check
```

## Contribute
The project uses the [project-workflows](project-workflows/README.md) skills pinned in the submodule, configured by [docs/project-workflows.toml](docs/project-workflows.toml). Agents start from [AGENTS.md](AGENTS.md).

To get a new checkout ready, paste this into your agent:

```text
Read this project's README and AGENTS. Help me get its declared Project Workflows source ready in my checkout (the project-workflows submodule), then read project-workflows/setup-project-workflows/SKILL.md and follow "Onboard a collaborator". Preserve the project's pin, configuration and other contributors' work. Start with direct file-based skill use. Finish by showing me how to start coordinate-project-contribution here.
```

To start a piece of work, paste this:

```text
Read project-workflows/coordinate-project-contribution/SKILL.md and ask me to describe the contribution I want to make, then help me start it. Read AGENTS.md, TODO.md and the relevant spikes; follow the humans' existing direction. Use run-project-spike for your own thread of work, preserve other agents' spikes, use commit-work for atomic checkpoints, and surface material blockers.
```
