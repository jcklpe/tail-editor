# Agent Instructions
Instructions for AI agents working in this repository. Humans should start with [README.md](README.md).

## What this project is
tailless is a local-first block editor and content store: a Notion/Gutenberg-like desktop app (Tauri + Vue, Rust backend) that saves every block as a node of structured data, plus a content library and CLI that agents use to read and change the same content. "Headless and tailless": the store is the CMS, and the editor app, agents, CLI and websites that render the content are all separate clients of it. The [brief](docs/brief.md) states the goals and hard requirements; read it before design or architecture changes.

It is one person's project. The author is a designer who reads Vue and some Rust; optimize for code they can follow over cleverness.

## Workflow source
Use the complete `project-workflows/` package at the parent gitlink's exact shared revision. Read this project's [configuration](docs/project-workflows.toml) (`project.root = ".."`, `adoption.mode = "shared"`). Keep the package detached and unchanged; no project branch is required. Project rules in this file override the package's shared defaults. Load the package skill for the task at hand: `run-project-spike`, `commit-work`, `capture-for-later`, `triage-project-misc`, `coordinate-project-contribution`, `draft-approval-slate`, `setup-project-workflows`, `update-project-workflows`. Upgrade the pin only with `update-project-workflows` and only when asked.

This project has not adopted the agent-policy system; there is no policy index. Do not create one unless the author asks.

Coordination is local (`coordination.mode = "local"`): no forge, issues or pull requests. Work is tracked in [TODO.md](TODO.md) and spike pairs, and one branch is enough for solo work.

## Documentation
- [README.md](README.md): what the project is, how to run and check it, and how to clone it.
- [TODO.md](TODO.md): short index of active spikes, QA waiting on the author, and recent history.
- [docs/brief.md](docs/brief.md): founding brief and hard requirements.
- [docs/content-graph.md](docs/content-graph.md): the stored content format and the write operations.
- `docs/active-spikes/`: one conceptual doc plus one `.todo.md` per active spike (`run-project-spike`).
- `docs/scratch/`: provisional notes; use `capture-for-later` for parked ideas. Created when first needed.
- `docs/archive/`: closed spikes, historical only. Created when first needed.

Do not add README files inside `docs/` subfolders. Keep user decisions distinguishable from agent proposals in spike docs.

## Architecture rules
- **One write path.** Every change to stored content, from the editor, the CLI or an agent, goes through the `tailless-store` crate's operations, which validate the whole graph before anything is written. Do not write content files directly from the frontend or from ad hoc scripts.
- **Optimistic concurrency.** Writes carry the revision they were based on; a mismatch is a conflict, never a silent overwrite.
- **Small, generic node types.** Every block is an addressable node, but avoid ontology sprawl: add a node type only when real content needs it, and keep presentation in the loose `style` bag.
- **Decoupled clients.** The editor does not render through, or run inside, any website. Websites read the content files themselves.
- **Rich text is borrowed, blocks are ours.** Each text block hosts its own small ProseMirror instance; the block layer (tree, selection, moving, settings) is project code.

## Content and privacy
`fixtures/` holds copies of real published site content for development and tests. Do not add unpublished drafts, personal data or credentials to the repository. Machine-specific paths belong in an ignored `docs/project-workflows.local.toml` `[references]` table, never in tracked files.

## Validation
Run the commands in the configuration's `[validation]` table after code changes:

- `cargo test --workspace`
- `cargo clippy --workspace -- -D warnings`
- `npm --prefix app run check` (frontend unit tests, type check and build)

Report failures with their output. UI changes also need a look in the running app (`npm --prefix app run desktop`) or the browser dev build before they are called done; say so when that check was not possible.

## Git
Agents commit as they go: a coherent checkpoint as soon as a piece of work is done and checked, using `commit-work` for scope, message and the `Spike:` or `Patch:` trailer. Never push. Never add `Co-Authored-By` or other agent attribution trailers. Preserve concurrent work: no stashing, resetting or force checkouts to make a task easier.

## Markdown style
Keep each prose paragraph and each comment paragraph on one line and let editors wrap it. No blank line between a heading and its content. Avoid reflow-only edits.

## CLAUDE.md
`CLAUDE.md` is a symlink to this file. Edit `AGENTS.md`.
