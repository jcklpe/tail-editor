// The editor's only route to stored content. In the desktop app this is Tauri commands backed by tailless-store; in a plain browser it is the dev server's HTTP bridge to the tailless CLI. Both end in the same Rust write path.
import type { Graph, GraphNode, Op } from './graph';

export type SiteFieldType = 'text' | 'link' | 'image' | 'file' | 'select' | 'boolean' | 'number' | 'date';

export interface SiteFieldOption {
  label: string;
  value: string;
}

export interface SiteFieldDef {
  key: string;
  label: string;
  type: SiteFieldType;
  hint?: string;
  required?: boolean;
  options?: Array<string | SiteFieldOption>;
}

export interface SiteContentType {
  schema?: string;
  type?: string;
  kind: string;
  label: string;
  icon?: string;
  fields: SiteFieldDef[];
}

export interface SiteBlockContract {
  schema?: string;
  type?: string;
  name: string;
  label: string;
  hint?: string;
  fields: SiteFieldDef[];
  children?: string[];
}

export interface SiteTemplate {
  schema?: string;
  type?: string;
  id: string;
  label: string;
  kind: string;
  doc?: Record<string, unknown>;
  children: string[];
  nodes: Record<string, GraphNode>;
}

export interface SiteThemePayload {
  dir?: string;
  contentTypes: SiteContentType[];
  blocks: SiteBlockContract[];
  templates: SiteTemplate[];
}

export interface DocumentSummary {
  path: string;
  title: string;
  kind: string;
  slug: string;
  date?: string;
  excerpt?: string;
}

export interface ImportedMedia {
  asset_id: string;
  src: string;
  width?: number;
  height?: number;
  kind: string;
  path: string;
}

export interface Loaded {
  graph: Graph;
  revision: string;
}

export class ConflictError extends Error {}

export interface EditorConfig {
  contentDir?: string;
  frontendDir?: string;
  siteThemeDir?: string;
  frontendCmd?: string;
  liveUrl?: string;
  serverUrl?: string;
  editorTheme?: string;
  appearance?: 'system' | 'light' | 'dark';
}

export interface FrontendStatus {
  reachable: boolean;
  managedRunning: boolean;
  pid?: number;
  dir?: string;
  command?: string;
  liveUrl?: string;
  serverUrl?: string;
  logs: string[];
}

export interface Backend {
  kind: 'desktop' | 'browser';
  config(): Promise<EditorConfig>;
  saveConfig(next: EditorConfig): Promise<EditorConfig>;
  loadSiteTheme(dir?: string, contentDir?: string): Promise<SiteThemePayload>;
  saveBlockContract(dir: string | undefined, contentDir: string | undefined, contract: SiteBlockContract): Promise<SiteThemePayload>;
  frontendStatus(url?: string, serverUrl?: string): Promise<FrontendStatus>;
  frontendStart(opts: { dir?: string; command?: string; url?: string; serverUrl?: string }): Promise<FrontendStatus>;
  frontendStop(url?: string, serverUrl?: string): Promise<FrontendStatus>;
  openExternal(url: string): Promise<void>;
  list(dir: string): Promise<DocumentSummary[]>;
  read(path: string): Promise<Loaded>;
  apply(path: string, base: string, ops: Op[]): Promise<Loaded>;
  // Makes a new document in `dir` named after its title; never overwrites. Resolves to the new file's path.
  create(dir: string, title: string, kind: string): Promise<{ path: string }>;
  // Gives a document a new slug, renaming its file; the doc's slug and ID follow. Resolves to the new path.
  rename(path: string, slug: string): Promise<{ path: string }>;
  duplicate(path: string): Promise<{ path: string }>;
  remove(path: string): Promise<void>;
  importMedia(dir: string, file: File): Promise<ImportedMedia>;
  mediaUrl(dir: string, src: string): string;
  // Calls back with the new revision whenever the file changes on disk. Returns a function that stops watching.
  watch(path: string, onChange: (revision: string) => void): Promise<() => void>;
  pickFolder(): Promise<string | null>;
}

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export function resolveMediaSrc(dir: string, src: string): string {
  if (!src || /^(https?:|data:|blob:|\/|tailless-media:)/i.test(src)) return src;
  if (isTauri) return `tailless-media://localhost/?dir=${encodeURIComponent(dir)}&src=${encodeURIComponent(src)}`;
  return `/api/media?dir=${encodeURIComponent(dir)}&src=${encodeURIComponent(src)}`;
}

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
    config: () => call('read_editor_config', {}),
    saveConfig: (next) => call('save_editor_config', { config: next }),
    loadSiteTheme: (dir, contentDir) => call('load_site_theme', { dir, contentDir }),
    saveBlockContract: (dir, contentDir, contract) => call('save_block_contract', { dir, contentDir, contract }),
    frontendStatus: (url, serverUrl) => call('frontend_status', { url, serverUrl }),
    frontendStart: (opts) => call('frontend_start', opts),
    frontendStop: (url, serverUrl) => call('frontend_stop', { url, serverUrl }),
    openExternal: (url) => call('open_external_url', { url }),
    list: (dir) => call('list_documents', { dir }),
    read: (path) => call('read_document', { path }),
    apply: (path, base, ops) => call('apply_operations', { path, base, ops }),
    create: (dir, title, kind) => call('create_document', { dir, title, kind }),
    rename: (path, slug) => call('rename_document', { path, slug }),
    duplicate: (path) => call('duplicate_document', { path }),
    remove: (path) => call('delete_document', { path }),
    async importMedia(dir, file) {
      const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
      return call('import_media_bytes', { dir, name: file.name, bytes });
    },
    mediaUrl: (dir, src) => resolveMediaSrc(dir, src),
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
    config: () => request<EditorConfig>('/api/config').catch(() => ({})),
    saveConfig: (next) =>
      request<EditorConfig>('/api/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) }),
    loadSiteTheme: (dir, contentDir) => {
      const qs = new URLSearchParams();
      if (dir) qs.set('dir', dir);
      if (contentDir) qs.set('contentDir', contentDir);
      const q = qs.toString();
      return request<SiteThemePayload>(q ? `/api/site-theme?${q}` : '/api/site-theme').catch(() => ({
        contentTypes: [],
        blocks: [],
        templates: [],
      }));
    },
    saveBlockContract: (dir, contentDir, contract) =>
      request<SiteThemePayload>('/api/site-theme/block', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dir, contentDir, contract }),
      }),
    frontendStatus: (url, serverUrl) => {
      const qs = new URLSearchParams();
      if (url) qs.set('url', url);
      if (serverUrl) qs.set('serverUrl', serverUrl);
      const q = qs.toString();
      return request<FrontendStatus>(q ? `/api/frontend/status?${q}` : '/api/frontend/status');
    },
    frontendStart: (opts) =>
      request<FrontendStatus>('/api/frontend/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(opts) }),
    frontendStop: (url, serverUrl) =>
      request<FrontendStatus>('/api/frontend/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, serverUrl }) }),
    openExternal: async (url) => {
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    list: (dir) => request(`/api/list?dir=${encodeURIComponent(dir)}`),
    read: (path) => request(`/api/read?path=${encodeURIComponent(path)}`),
    apply: (path, base, ops) =>
      request('/api/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, base, ops }) }),
    create: (dir, title, kind) =>
      request('/api/create', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dir, title, kind }) }),
    rename: (path, slug) =>
      request('/api/rename', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, slug }) }),
    duplicate: (path) =>
      request('/api/duplicate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) }),
    remove: async (path) => {
      await request('/api/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) });
    },
    importMedia: async (dir, file) =>
      request(`/api/import-media?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: await file.arrayBuffer(),
      }),
    mediaUrl: (dir, src) => resolveMediaSrc(dir, src),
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
