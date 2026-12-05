// The editor's only route to stored content. In the desktop app this is Tauri commands backed by tailless-store; in a plain browser it is the dev server's HTTP bridge to the tailless CLI. Both end in the same Rust write path.
import type { Graph, Op } from './graph';

export interface DocumentSummary {
  path: string;
  title: string;
  kind: string;
  slug: string;
}

export interface Loaded {
  graph: Graph;
  revision: string;
}

export class ConflictError extends Error {}

export interface Backend {
  kind: 'desktop' | 'browser';
  list(dir: string): Promise<DocumentSummary[]>;
  read(path: string): Promise<Loaded>;
  apply(path: string, base: string, ops: Op[]): Promise<Loaded>;
  // Makes a new document in `dir` named after its title; never overwrites. Resolves to the new file's path.
  create(dir: string, title: string, kind: string): Promise<{ path: string }>;
  // Gives a document a new slug, renaming its file; the doc's slug and ID follow. Resolves to the new path.
  rename(path: string, slug: string): Promise<{ path: string }>;
  // Calls back with the new revision whenever the file changes on disk. Returns a function that stops watching.
  watch(path: string, onChange: (revision: string) => void): Promise<() => void>;
  pickFolder(): Promise<string | null>;
}

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function asError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith('conflict') ? new ConflictError(message) : new Error(message);
}

async function desktopBackend(): Promise<Backend> {
  const { invoke } = await import('@tauri-apps/api/core');
  const { listen } = await import('@tauri-apps/api/event');
  const call = async <T>(command: string, args: Record<string, unknown>) => {
    try {
      return await invoke<T>(command, args);
    } catch (error) {
      throw asError(error);
    }
  };
  return {
    kind: 'desktop',
    list: (dir) => call('list_documents', { dir }),
    read: (path) => call('read_document', { path }),
    apply: (path, base, ops) => call('apply_operations', { path, base, ops }),
    create: (dir, title, kind) => call('create_document', { dir, title, kind }),
    rename: (path, slug) => call('rename_document', { path, slug }),
    async watch(path, onChange) {
      await call('watch_document', { path });
      const unlisten = await listen<{ path: string; revision: string }>('document-changed', (event) => {
        if (event.payload.path === path) onChange(event.payload.revision);
      });
      return unlisten;
    },
    async pickFolder() {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const picked = await open({ directory: true });
      return typeof picked === 'string' ? picked : null;
    },
  };
}

function browserBackend(): Backend {
  const request = async <T>(url: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(url, init);
    const body = await response.json();
    if (!response.ok) throw asError(body.error ?? response.statusText);
    return body as T;
  };
  return {
    kind: 'browser',
    list: (dir) => request(`/api/list?dir=${encodeURIComponent(dir)}`),
    read: (path) => request(`/api/read?path=${encodeURIComponent(path)}`),
    apply: (path, base, ops) =>
      request('/api/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, base, ops }) }),
    create: (dir, title, kind) =>
      request('/api/create', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dir, title, kind }) }),
    rename: (path, slug) =>
      request('/api/rename', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, slug }) }),
    async watch(path, onChange) {
      // No file events in the browser bridge; poll the revision instead.
      let last = '';
      const timer = window.setInterval(async () => {
        try {
          const { revision } = await request<{ revision: string }>(`/api/revision?path=${encodeURIComponent(path)}`);
          if (last && revision !== last) onChange(revision);
          last = revision;
        } catch {
          // Ignore transient failures; the next poll retries.
        }
      }, 1000);
      return () => window.clearInterval(timer);
    },
    async pickFolder() {
      return window.prompt('Folder of content graph JSON files');
    },
  };
}

export const backend: Promise<Backend> = isTauri ? desktopBackend() : Promise.resolve(browserBackend());
