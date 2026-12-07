// Editor state and actions. Every change becomes store operations sent through the backend; nothing here writes files.
import type { EditorView } from 'prosemirror-view';
import { TextSelection } from 'prosemirror-state';
import { nextTick, reactive, toRaw } from 'vue';
import {
  backend,
  ConflictError,
  resolveMediaSrc,
  type DocumentSummary,
  type EditorConfig,
  type FrontendStatus,
  type SiteBlockContract,
  type SiteFieldDef,
  type SiteTemplate,
  type SiteThemePayload,
} from './backend';
import { applyLocal, newNodeId, plainText, siblingsOf, TEXT_TYPES, type Graph, type GraphNode, type Op, type Span, type TableCell, type TableRow } from './graph';
import { typoraKey } from './typora';
import { filterKinds, turnInto, turnIntoContract, type BlockKind, type SlashChoice } from './blocks';
import { initTheme } from './theme';
import {
  blockRange,
  orderedTextRange,
  replaceCrossBlockTextOps,
  stepHead,
  textBlocksInOrder as textBlockOrder,
  type TextEndpoint,
  type TextRangeSelection,
} from './selection';
import { FRAGMENT_TYPE, crossBlockFragmentOf, fragmentOf, pasteOps, toHtml, toMarkdown, type Fragment } from './clipboard';
import { clearHistory, record, redoStack, undoStack, type HistoryEntry } from './history';
import { sliceSpans, spanLength } from './spans';

export type FocusTarget = { id: string; pos: 'start' | 'end' | number };
// The open slash menu: which block, where the `/` is, what has been typed after it, and where to draw the menu.
export type SlashState = { id: string; from: number; query: string; x: number; y: number; index: number };
// The open link editor (⌘K or /link): which block, the current address, optional label insertion when cursor was empty, and where to draw it.
export type LinkState = { id: string; href: string; x: number; y: number; empty?: boolean };
// The floating formatting bar above a text selection.
export type ToolbarState = {
  id: string;
  x: number;
  y: number;
  marks: Record<string, boolean>;
  highlightClass: string;
  hasLink: boolean;
};
// Block handle menu (`⠿`).
export type BlockMenuState = { id: string; x: number; y: number };

export type EditorActiveView = 'document' | 'site-settings' | 'editor-settings';

function makeScratchPost(): Graph {
  return {
    doc: {
      schema: 'content-graph/0.1',
      id: 'post-untitled',
      kind: 'post',
      slug: 'untitled',
      title: '',
      children: ['p-initial'],
    },
    nodes: {
      'p-initial': {
        id: 'p-initial',
        type: 'paragraph',
        inline: [],
      },
    },
    assets: {},
  };
}

export const state = reactive({
  dir: '',
  docs: [] as DocumentSummary[],
  path: '',
  graph: null as Graph | null,
  revision: '',
  activeView: 'document' as EditorActiveView,
  siteSettingsPath: '',
  siteSettingsDoc: null as Record<string, unknown> | null,
  siteSettingsRevision: '',
  selected: null as string | null,
  // Several sibling blocks selected together (see selection.ts). Empty unless at least two are selected; `selected` is null meanwhile.
  range: [] as string[],
  // A partial text selection starting in one text block and ending in another.
  textRange: null as TextRangeSelection | null,
  focus: null as FocusTarget | null,
  slash: null as SlashState | null,
  link: null as LinkState | null,
  toolbar: null as ToolbarState | null,
  blockMenu: null as BlockMenuState | null,
  textSelectionScope: null as { id: string; allSelected: boolean } | null,
  editingFootnote: null as { footnotesId: string; noteId: string } | null,
  dropTarget: null as { id: string; after: boolean } | null,
  draggingId: null as string | null,
  groupVisuals: {} as Record<string, 'vertical' | 'horizontal'>,
  findOpen: false,
  hoveredBlock: null as string | null,
  hoveredGutter: null as string | null,
  frontendDir: '',
  siteThemeDir: '',
  siteTheme: { contentTypes: [], blocks: [], templates: [] } as SiteThemePayload,
  frontendCmd: 'corepack pnpm start:frontend',
  frontendStarting: false,
  frontendStatus: { reachable: false, managedRunning: false, logs: [] } as FrontendStatus,
  saving: false,
  liveUrl: '',
  serverUrl: 'http://127.0.0.1:3001',
  status: '',
  error: '',
});

// Text typed but not yet sent, per block. Flushed on a short debounce or before any structural change.
const pendingText = new Map<string, Span[]>();
let flushTimer: number | undefined;
let queue: Promise<void> = Promise.resolve();
let inFlight = 0;
let externalRevision = '';
let stopWatching: (() => void) | null = null;
// The last graph the store confirmed. Undo steps are worked out against it, not against the optimistic graph on screen.
let confirmed: Graph | null = null;
// Revisions this editor wrote itself, so the file watcher does not report our own saves as outside changes.
const ownRevisions = new Set<string>();
let statusTimer: number | undefined;

function loadGroupVisuals(): Record<string, 'vertical' | 'horizontal'> {
  try {
    const raw = localStorage.getItem('tailless.groupVisuals');
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}
state.groupVisuals = loadGroupVisuals();

export const GROUP_ROLE_PRESETS = [
  { value: '', label: 'Default group' },
  { value: 'hero', label: 'Hero section' },
  { value: 'testimonials', label: 'Testimonials section' },
  { value: 'side-projects', label: 'Side projects section' },
  { value: 'callout', label: 'Callout' },
  { value: 'solution', label: 'Solution' },
  { value: 'pair', label: 'Paired content' },
  { value: 'float-breakout', label: 'Float breakout' },
  { value: 'toc-ignore', label: 'Ignore in TOC' },
] as const;

export const GROUP_TREATMENT_PRESETS = [
  { value: '', label: 'Standard' },
  { value: 'media-text', label: 'Media & Text' },
] as const;

export function getGroupVisualLayout(nodeId: string): 'vertical' | 'horizontal' {
  const node = state.graph?.nodes[nodeId];
  const style = (node?.style ?? {}) as Record<string, unknown>;
  if (style.layout === 'horizontal' || style.treatment === 'media-text') return 'horizontal';
  const cls = typeof style.className === 'string' ? style.className.split(/\s+/) : [];
  if (cls.includes('is-layout-flex') || cls.includes('is-style-timeline')) return 'horizontal';
  const key = `${state.path}::${nodeId}`;
  return state.groupVisuals[key] === 'horizontal' ? 'horizontal' : 'vertical';
}

export function setGroupVisualLayout(nodeId: string, layout: 'vertical' | 'horizontal') {
  const node = state.graph?.nodes[nodeId];
  if (node) {
    const nextStyle: Record<string, unknown> = { ...((node.style as Record<string, unknown>) ?? {}) };
    if (layout === 'horizontal') {
      nextStyle.layout = 'horizontal';
    } else {
      delete nextStyle.layout;
      if (typeof nextStyle.className === 'string') {
        const cleaned = nextStyle.className
          .split(/\s+/)
          .filter((t) => t && t !== 'is-layout-flex' && t !== 'wp-block-group-is-layout-flex')
          .join(' ');
        if (cleaned) nextStyle.className = cleaned;
        else delete nextStyle.className;
      }
    }
    void setFields(nodeId, { style: Object.keys(nextStyle).length ? nextStyle : null });
  }
  const key = `${state.path}::${nodeId}`;
  delete state.groupVisuals[key];
  remember('tailless.groupVisuals', JSON.stringify(state.groupVisuals));
}

export function setGroupTreatment(nodeId: string, treatment: string) {
  const node = state.graph?.nodes[nodeId];
  if (!node) return;
  const nextStyle: Record<string, unknown> = { ...((node.style as Record<string, unknown>) ?? {}) };
  if (treatment) {
    nextStyle.treatment = treatment;
    if (treatment === 'media-text') nextStyle.layout = 'horizontal';
  } else {
    delete nextStyle.treatment;
  }
  void setFields(nodeId, { style: Object.keys(nextStyle).length ? nextStyle : null });
}

// Short notes in the status bar clear themselves; errors stay until the next successful save.
function note(message: string) {
  state.status = message;
  window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => (state.status = ''), 4000);
}

const remember = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable; the editor works without it.
  }
};
const recall = (key: string) => {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};

export async function refreshSiteTheme(explicitDir?: string) {
  try {
    const payload = await (await backend).loadSiteTheme(explicitDir || state.siteThemeDir || undefined, state.dir || undefined);
    state.siteTheme = payload;
    if (payload.dir) state.siteThemeDir = payload.dir;
  } catch {
    state.siteTheme = { contentTypes: [], blocks: [], templates: [] };
  }
}

export async function openFolder(dir: string) {
  const api = await backend;
  state.error = '';
  const prevKind = state.graph?.doc.kind;
  const prevSlug = state.graph?.doc.slug;
  try {
    state.docs = await api.list(dir);
    state.dir = dir;
    remember('tailless.dir', dir);
    void refreshSiteTheme();
    if (state.path && !state.docs.some((doc) => doc.path === state.path)) {
      const matching =
        (prevSlug &&
          state.docs.find(
            (doc) => doc.slug === prevSlug && (!prevKind || doc.kind === prevKind),
          )) ||
        (prevSlug ? state.docs.find((doc) => doc.slug === prevSlug) : undefined);
      if (matching) {
        await openDocument(matching.path);
      } else {
        stopWatching?.();
        stopWatching = null;
        pendingText.clear();
        clearHistory();
        state.path = '';
        state.graph = null;
        confirmed = null;
        state.revision = '';
        remember('tailless.path', '');
      }
    }
  } catch (error) {
    state.error = `Could not list ${dir}: ${(error as Error).message}`;
  }
}

export async function refreshWorkspace() {
  if (!state.dir) return;
  await openFolder(state.dir);
  if (state.path && state.docs.some((doc) => doc.path === state.path) && !inFlight) {
    await reloadFromDisk('Refreshed folder');
  } else {
    note('Refreshed folder');
  }
}

export async function pickFolder() {
  const dir = await (await backend).pickFolder();
  if (!dir) return;
  await openFolder(dir);
  if (state.activeView === 'site-settings') await loadSiteSettings();
  const contentDocs = state.docs.filter((doc) => doc.kind !== 'settings');
  if (!state.path || !contentDocs.some((doc) => doc.path === state.path)) {
    if (contentDocs[0]) {
      await openDocument(contentDocs[0].path);
    } else if (state.dir) {
      await newDocument('post');
    }
  }
}

// The open file changed on disk. Our own saves are ignored; a change from elsewhere reloads once nothing of ours is waiting.
function onOutsideChange(revision: string) {
  if (ownRevisions.has(revision)) return;
  externalRevision = revision;
  if (!inFlight && revision !== state.revision) void reloadFromDisk('Updated from disk');
}

// Files renamed while saves were queued for them: each queued save follows its file to the new name.
const renamedPaths = new Map<string, string>();
function currentPath(path: string): string {
  for (let next = renamedPaths.get(path); next; next = renamedPaths.get(path)) path = next;
  return path;
}

export async function openDocument(path: string) {
  await flushNow();
  const api = await backend;
  stopWatching?.();
  stopWatching = null;
  state.error = '';
  try {
    const loaded = await api.read(path);
    pendingText.clear();
    clearHistory();
    state.path = path;
    state.graph = loaded.graph;
    confirmed = loaded.graph;
    state.revision = loaded.revision;
    state.activeView = 'document';
    state.selected = null;
    state.range = [];
    state.textRange = null;
    state.toolbar = null;
    state.blockMenu = null;
    state.editingFootnote = null;
    state.dropTarget = null;
    state.draggingId = null;
    externalRevision = '';
    remember('tailless.path', path);
    stopWatching = await api.watch(path, onOutsideChange);
    const staleOps = renumberFootnoteOps(loaded.graph);
    if (staleOps.length) void send(staleOps, { kind: 'history' });
  } catch (error) {
    state.error = `Could not open ${path}: ${(error as Error).message}`;
  }
}

export function initScratchPost() {
  stopWatching?.();
  stopWatching = null;
  pendingText.clear();
  clearHistory();
  const scratch = makeScratchPost();
  state.path = '';
  state.graph = scratch;
  confirmed = scratch;
  state.revision = '';
  state.activeView = 'document';
  state.selected = null;
  state.range = [];
  state.textRange = null;
  state.focus = { id: 'p-initial', pos: 'start' };
}

// Makes an untitled document in the open folder, opens it, and puts the cursor in the title with the placeholder name selected.
export async function newDocument(kind = 'post', template?: SiteTemplate) {
  if (!state.dir) return;
  const api = await backend;
  state.error = '';
  try {
    const resolvedKind = template?.kind || kind;
    const { path } = await api.create(state.dir, 'Untitled', resolvedKind);
    if (template) {
      const loaded = await api.read(path);
      const ops: Op[] = [];
      for (const oldChild of [...loaded.graph.doc.children]) {
        ops.push({ op: 'delete', node: oldChild });
      }
      const docFields: Record<string, unknown> = { ...(template.doc ?? {}), template: template.id };
      if (Object.keys(docFields).length) {
        ops.push({ op: 'setDoc', fields: docFields });
      }
      const idMap = new Map<string, string>();
      const taken = new Set<string>(Object.keys(loaded.graph.nodes).filter((id) => !loaded.graph.doc.children.includes(id)));
      const cloneSubtree = (oldId: string, parent: string | null, index: number) => {
        const srcNode = template.nodes[oldId];
        if (!srcNode) return;
        const freshId = newNodeId(loaded.graph, srcNode.type, '', taken);
        idMap.set(oldId, freshId);
        const clone: GraphNode = structuredClone(srcNode);
        clone.id = freshId;
        if (clone.children) clone.children = [];
        if (parent === null) delete clone.parent;
        else clone.parent = parent;
        ops.push({ op: 'insert', node: clone, parent, index });
        (srcNode.children ?? []).forEach((childId, childIdx) => cloneSubtree(childId, freshId, childIdx));
      };
      (template.children ?? []).forEach((rootId, idx) => cloneSubtree(rootId, null, idx));
      if (ops.length) await api.apply(path, loaded.revision, ops);
    }
    state.docs = await api.list(state.dir);
    await openDocument(path);
    await nextTick();
    const title = document.querySelector<HTMLElement>('.document-title');
    if (title) {
      title.focus();
      window.getSelection()?.selectAllChildren(title);
    }
  } catch (error) {
    state.error = `Could not create a document: ${(error as Error).message}`;
  }
}

export function setLiveUrl(url: string) {
  const cleaned = url.trim().replace(/\/+$/, '');
  state.liveUrl = cleaned;
  remember('tailless.liveUrl', cleaned);
}

export function liveDocUrl(): string {
  const doc = state.graph?.doc;
  const base = state.liveUrl.trim().replace(/\/+$/, '');
  if (!doc || !base || doc.kind === 'settings') return '';
  if (doc.kind === 'page') {
    const rawUri = typeof doc.uri === 'string' && doc.uri.trim() ? doc.uri.trim() : doc.slug === 'home' ? '/' : `/${doc.slug}/`;
    const normalized = rawUri.startsWith('/') ? rawUri : `/${rawUri}`;
    return `${base}${normalized}`;
  }
  if (doc.kind === 'caseStudy' || doc.kind === 'case-study') {
    return `${base}/case-studies/${doc.slug}`;
  }
  return `${base}/writing/${doc.slug}`;
}

export async function refreshFrontendStatus(): Promise<FrontendStatus> {
  try {
    const status = await (await backend).frontendStatus(state.liveUrl || undefined, state.serverUrl || undefined);
    state.frontendStatus = status;
    if (status.liveUrl && !state.liveUrl) state.liveUrl = status.liveUrl;
    if (status.serverUrl && !state.serverUrl) state.serverUrl = status.serverUrl;
    return status;
  } catch {
    return state.frontendStatus;
  }
}

export async function openEditorSettings() {
  state.activeView = 'editor-settings';
  await refreshFrontendStatus();
}

export function toggleEditorSettings() {
  if (state.activeView === 'editor-settings') {
    state.activeView = 'document';
    return;
  }
  void openEditorSettings();
}

export async function loadSiteSettings() {
  state.error = '';
  if (!state.dir) {
    state.siteSettingsPath = '';
    state.siteSettingsDoc = null;
    state.siteSettingsRevision = '';
    return;
  }
  const api = await backend;
  if (!state.docs.length) {
    state.docs = await api.list(state.dir).catch(() => state.docs);
  }
  const entry = state.docs.find((doc) => doc.kind === 'settings');
  if (!entry) {
    state.siteSettingsPath = '';
    state.siteSettingsDoc = {
      schema: 'content-graph/0.1',
      id: 'settings-site',
      kind: 'settings',
      slug: 'site-settings',
      title: 'Site Settings',
      footerLinks: [],
      children: [],
    };
    state.siteSettingsRevision = '';
    return;
  }
  try {
    const loaded = await api.read(entry.path);
    state.siteSettingsPath = entry.path;
    state.siteSettingsDoc = { ...loaded.graph.doc };
    state.siteSettingsRevision = loaded.revision;
  } catch (error) {
    state.error = `Could not read site settings: ${(error as Error).message}`;
  }
}

export async function openSiteSettings() {
  state.activeView = 'site-settings';
  await loadSiteSettings();
}

export function toggleSiteSettings() {
  if (state.activeView === 'site-settings') {
    state.activeView = 'document';
    return;
  }
  void openSiteSettings();
}

export function closeSettingsView() {
  state.activeView = 'document';
}

export async function saveSiteSettings(fields: Record<string, unknown>) {
  if (!state.dir) {
    state.error = 'Choose a content folder in Editor Settings before saving site settings.';
    return;
  }
  const api = await backend;
  state.error = '';
  try {
    let targetPath = state.siteSettingsPath;
    let baseRevision = state.siteSettingsRevision;
    if (!targetPath) {
      const created = await api.create(state.dir, 'Site Settings', 'settings');
      targetPath = created.path;
      const loaded = await api.read(targetPath);
      baseRevision = loaded.revision;
      state.docs = await api.list(state.dir);
    }
    const saved = await api.apply(targetPath, baseRevision, [{ op: 'setDoc', fields }]);
    state.siteSettingsPath = targetPath;
    state.siteSettingsDoc = { ...saved.graph.doc };
    state.siteSettingsRevision = saved.revision;
    if (state.path === targetPath) {
      state.graph = saved.graph;
      confirmed = saved.graph;
      state.revision = saved.revision;
    }
    note('Site settings saved');
  } catch (error) {
    state.error = `Could not save site settings: ${(error as Error).message}`;
  }
}

export async function saveEditorSettings(next: EditorConfig): Promise<EditorConfig | null> {
  state.error = '';
  const cleanedUrl = (next.liveUrl ?? '').trim().replace(/\/+$/, '');
  const cleanedServer = (next.serverUrl ?? '').trim().replace(/\/+$/, '');
  const payload: EditorConfig = {
    contentDir: next.contentDir?.trim() || undefined,
    frontendDir: next.frontendDir?.trim() || undefined,
    siteThemeDir: next.siteThemeDir?.trim() || undefined,
    frontendCmd: next.frontendCmd?.trim() || undefined,
    liveUrl: cleanedUrl || undefined,
    serverUrl: cleanedServer || undefined,
    editorTheme: next.editorTheme?.trim() || undefined,
    appearance: next.appearance,
  };
  try {
    const saved = await (await backend).saveConfig(payload);
    state.frontendDir = (saved.frontendDir || '').trim();
    state.siteThemeDir = (saved.siteThemeDir || '').trim();
    state.frontendCmd = (saved.frontendCmd || 'corepack pnpm start:frontend').trim();
    state.liveUrl = (saved.liveUrl || '').trim().replace(/\/+$/, '');
    state.serverUrl = (saved.serverUrl || 'http://127.0.0.1:3001').trim().replace(/\/+$/, '');
    remember('tailless.liveUrl', state.liveUrl);
    remember('tailless.serverUrl', state.serverUrl);
    if (saved.contentDir && saved.contentDir !== state.dir) {
      await openFolder(saved.contentDir);
    }
    await refreshSiteTheme(state.siteThemeDir || undefined);
    state.status = 'Editor settings saved';
    await refreshFrontendStatus();
    return saved;
  } catch (error) {
    state.error = `Could not save editor settings: ${(error as Error).message}`;
    return null;
  }
}

export async function pickFrontendFolder(): Promise<string | null> {
  try {
    return await (await backend).pickFolder();
  } catch (error) {
    state.error = (error as Error).message;
    return null;
  }
}

export async function startFrontendServer() {
  if (!state.frontendDir.trim()) {
    state.activeView = 'editor-settings';
    state.status = 'Set a frontend folder in Editor Settings';
    return;
  }
  state.error = '';
  state.frontendStarting = true;
  state.status = 'Starting local preview…';
  try {
    const b = await backend;
    state.frontendStatus = await b.frontendStart({
      dir: state.frontendDir || undefined,
      command: state.frontendCmd || undefined,
      url: state.liveUrl || undefined,
      serverUrl: state.serverUrl || undefined,
    });
    const deadline = Date.now() + 25_000;
    while (!state.frontendStatus.reachable && Date.now() < deadline) {
      if (!state.frontendStatus.managedRunning) break;
      await new Promise((resolve) => setTimeout(resolve, 450));
      state.frontendStatus = await b.frontendStatus(state.liveUrl || undefined, state.serverUrl || undefined);
    }
    if (state.frontendStatus.reachable) {
      state.status = 'Local preview ready';
    } else if (!state.frontendStatus.managedRunning) {
      state.error = 'Local frontend exited before becoming reachable. Check Editor Settings logs.';
    } else {
      state.error = 'Timed out waiting for local frontend preview.';
    }
  } catch (error) {
    state.error = `Could not start local frontend: ${(error as Error).message}`;
  } finally {
    state.frontendStarting = false;
  }
}

export async function stopFrontendServer() {
  state.error = '';
  try {
    state.frontendStatus = await (await backend).frontendStop(state.liveUrl || undefined, state.serverUrl || undefined);
    state.frontendStarting = false;
    state.status = 'Local frontend stopped';
  } catch (error) {
    state.error = `Could not stop local frontend: ${(error as Error).message}`;
  }
}

export async function openLiveDoc() {
  const url = liveDocUrl() || state.liveUrl.trim().replace(/\/+$/, '');
  if (!url) {
    state.activeView = 'editor-settings';
    return;
  }
  const current = await refreshFrontendStatus();
  if (!current.reachable) {
    if (!state.frontendDir.trim()) {
      state.activeView = 'editor-settings';
      state.status = 'Set a frontend folder in Editor Settings to start preview';
      return;
    }
    await startFrontendServer();
    if (!state.frontendStatus.reachable) {
      state.activeView = 'editor-settings';
      return;
    }
  }
  try {
    await (await backend).openExternal(url);
  } catch (error) {
    state.error = `Could not open live URL: ${(error as Error).message}`;
  }
}

export async function openExternalUrl(url: string) {
  try {
    await (await backend).openExternal(url);
  } catch (error) {
    state.error = `Could not open ${url}: ${(error as Error).message}`;
  }
}

export async function restoreSession() {
  const cfg = await (await backend).config().catch(() => ({} as EditorConfig));
  if (cfg.appearance === 'light' || cfg.appearance === 'dark' || cfg.appearance === 'system') {
    initTheme(cfg.appearance);
  }
  state.liveUrl = (cfg.liveUrl || recall('tailless.liveUrl') || 'http://my-website.localhost').trim().replace(/\/+$/, '');
  state.serverUrl = (cfg.serverUrl || recall('tailless.serverUrl') || 'http://127.0.0.1:3001').trim().replace(/\/+$/, '');
  state.frontendDir = (cfg.frontendDir || '').trim();
  state.siteThemeDir = (cfg.siteThemeDir || '').trim();
  state.frontendCmd = (cfg.frontendCmd || 'corepack pnpm start:frontend').trim();
  void refreshFrontendStatus();
  // A folder given at launch wins over the remembered one, so `scripts/try` always opens its sandbox.
  const dir = (import.meta.env.VITE_TAILLESS_CONTENT_DIR as string | undefined) || recall('tailless.dir') || cfg.contentDir || '';
  if (dir) await openFolder(dir);
  else void refreshSiteTheme();
  const contentDocs = state.docs.filter((doc) => doc.kind !== 'settings');
  const listed = (path: string | undefined) => (path && contentDocs.some((doc) => doc.path === path) ? path : '');
  const path =
    listed(recall('tailless.path')) ||
    listed(import.meta.env.VITE_TAILLESS_DOCUMENT as string | undefined) ||
    contentDocs[0]?.path ||
    '';
  if (path) {
    await openDocument(path);
  } else if (state.dir) {
    await newDocument('post');
  } else {
    initScratchPost();
  }
}

// A graph from the store or disk, with typing that has not been sent yet laid on top, so adopting it never takes text away from a block being typed in.
function withPendingText(graph: Graph): Graph {
  const ops: Op[] = [...pendingText].filter(([id]) => graph.nodes[id]).map(([node, inline]) => ({ op: 'setInline', node, inline }));
  try {
    return ops.length ? applyLocal(graph, ops) : graph;
  } catch {
    return graph;
  }
}

async function reloadFromDisk(message: string) {
  if (!state.path) return;
  const loaded = await (await backend).read(state.path);
  state.graph = withPendingText(loaded.graph);
  confirmed = loaded.graph;
  state.revision = loaded.revision;
  if (state.selected && !loaded.graph.nodes[state.selected]) state.selected = null;
  note(message);
  const staleOps = renumberFootnoteOps(loaded.graph);
  if (staleOps.length) void send(staleOps, { kind: 'history' });
}

// Every batch is shown at once (applied to the graph on screen) and then saved, one batch at a time, in order. The store's result replaces the on-screen graph once nothing else is waiting. On a conflict the batch is retried once against the latest file, so an agent's edit elsewhere in the document does not discard local typing. Resolves to whether the batch was saved.
type SendMode = { kind: 'edit'; textNode?: string } | { kind: 'history' };

function send(rawOps: Op[], mode: SendMode = { kind: 'edit' }): Promise<boolean> {
  if (!rawOps.length || !state.graph) return queue.then(() => false);
  let ops = rawOps;
  let beforeScratch: Graph | null = null;
  try {
    beforeScratch = confirmed ?? toRaw(state.graph);
    let nextGraph = applyLocal(toRaw(state.graph), ops);
    if (mode.kind === 'edit') {
      const renumberOps = renumberFootnoteOps(nextGraph);
      if (renumberOps.length) {
        ops = [...ops, ...renumberOps];
        nextGraph = applyLocal(nextGraph, renumberOps);
      }
    }
    state.graph = nextGraph;
  } catch (error) {
    // An operation that does not apply here would not apply in the store either.
    state.error = (error as Error).message;
    return queue.then(() => false);
  }
  if (!state.path) {
    if (mode.kind === 'edit' && beforeScratch && state.graph) record(beforeScratch, state.graph, mode.textNode);
    confirmed = state.graph;
    return queue.then(() => true);
  }
  const queuedFor = state.path;
  inFlight++;
  state.saving = true;
  const result = queue.then(async () => {
    const api = await backend;
    const path = currentPath(queuedFor);
    try {
      let before = confirmed;
      let loaded;
      try {
        loaded = await api.apply(path, state.revision, ops);
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
        const fresh = await api.read(path);
        before = fresh.graph;
        loaded = await api.apply(path, fresh.revision, ops);
        note('Merged with a change made elsewhere');
      }
      if (mode.kind === 'edit' && before) record(before, loaded.graph, mode.textNode);
      confirmed = loaded.graph;
      state.revision = loaded.revision;
      ownRevisions.add(loaded.revision);
      if (inFlight === 1 && state.path === path) state.graph = withPendingText(loaded.graph);
      state.error = '';
      return true;
    } catch (error) {
      state.error = (error as Error).message;
      await reloadFromDisk('Reloaded after a failed save');
      return false;
    } finally {
      inFlight--;
      state.saving = inFlight > 0;
      if (!inFlight && externalRevision && externalRevision !== state.revision) {
        externalRevision = '';
        await reloadFromDisk('Updated from disk');
      }
    }
  });
  queue = result.then(() => undefined);
  return result;
}

function takePending(): Op[] {
  const ops: Op[] = [...pendingText].map(([node, inline]) => ({ op: 'setInline', node, inline }));
  pendingText.clear();
  window.clearTimeout(flushTimer);
  return ops;
}

function flushNow() {
  const ops = takePending();
  const textNode = ops.length === 1 && ops[0]!.op === 'setInline' ? ops[0]!.node : undefined;
  return send(ops, { kind: 'edit', textNode });
}

// Undo and redo flush pending typing first, so it becomes its own step. A step that no longer applies (the blocks it touched are gone) is dropped.
async function step(from: HistoryEntry[], to: HistoryEntry[], pick: (entry: HistoryEntry) => Op[], message: string) {
  await flushNow();
  const entry = from.pop();
  if (!entry) return;
  if (await send(pick(entry), { kind: 'history' })) {
    to.push(entry);
    note(message);
  }
}

let lastStepAt = 0;
export const undo = () => ((lastStepAt = Date.now()), step(undoStack, redoStack, (entry) => entry.undo, 'Undone'));
export const redo = () => ((lastStepAt = Date.now()), step(redoStack, undoStack, (entry) => entry.redo, 'Redone'));

// The browser's own undo and redo (the Edit menu, or a shortcut that reaches it) would rewrite a text field behind its editor's back, so they are turned into the document-wide undo, unless a key handler has just run that. Where the browser offers no cancelable event first, the text has already changed: editors check `changedByBrowserHistory` and throw that change away.
let browserHistoryAt = 0;
export const changedByBrowserHistory = () => Date.now() - browserHistoryAt < 100;

function onBrowserHistory(event: Event) {
  const type = (event as InputEvent).inputType;
  if (type !== 'historyUndo' && type !== 'historyRedo') return;
  if (event.type === 'beforeinput') event.preventDefault();
  else browserHistoryAt = Date.now();
  if (Date.now() - lastStepAt > 100) void (type === 'historyUndo' ? undo() : redo());
}
if (typeof document !== 'undefined') {
  document.addEventListener('beforeinput', onBrowserHistory, true);
  document.addEventListener('input', onBrowserHistory, true);
}

// Redraws an editor from its own state, replacing whatever the browser put in its DOM.
export function redrawEditor(view: EditorView) {
  const keep = view.state;
  view.updateState(keep.apply(keep.tr.delete(0, keep.doc.content.size)));
  view.updateState(keep);
}

// Structural changes always carry any pending text first, so operations reach the store in the order they happened.
function commit(ops: Op[]) {
  return send([...takePending(), ...ops]);
}

export function commitOps(ops: Op[]) {
  return commit(ops);
}

export function currentSpans(id: string): Span[] {
  return pendingText.get(id) ?? (state.graph?.nodes[id]?.inline as Span[] | undefined) ?? [];
}

export function updateText(id: string, spans: Span[]) {
  pendingText.set(id, spans);
  window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(() => void flushNow(), 400);
}

export function select(id: string | null) {
  state.selected = id;
  state.range = [];
  state.textRange = null;
  state.blockMenu = null;
  if (!id || state.textSelectionScope?.id !== id) state.textSelectionScope = null;
}

export function focusBlock(target: FocusTarget) {
  state.focus = target;
  select(target.id);
}

const editorViews = new Map<string, EditorView>();
let lastCursor: TextEndpoint | null = null;

export function registerEditorView(id: string, view: EditorView) {
  editorViews.set(id, view);
}
export function unregisterEditorView(id: string, view: EditorView) {
  if (editorViews.get(id) === view) editorViews.delete(id);
}
export function getEditorView(id: string): EditorView | undefined {
  return editorViews.get(id);
}
export function setLastCursor(id: string, pos: number) {
  lastCursor = { id, pos };
}
export function getLastCursor(): TextEndpoint | null {
  return lastCursor;
}

export function selectTextRange(anchor: TextEndpoint, head: TextEndpoint) {
  const graph = state.graph;
  if (!graph || anchor.id === head.id) return;
  const sel: TextRangeSelection = { anchor, head };
  if (!orderedTextRange(graph, sel)) return;
  state.textRange = sel;
  state.selected = null;
  state.range = [];
  state.textSelectionScope = null;
  state.slash = null;
  state.focus = null;
  if (document.activeElement instanceof HTMLElement && document.activeElement.closest('.document')) document.activeElement.blur();
  window.getSelection()?.removeAllRanges();
}

export function crossSelectionRangeFor(id: string): { from: number; to: number } | null {
  const graph = state.graph;
  const sel = state.textRange;
  if (!graph || !sel) return null;
  const ordered = orderedTextRange(graph, sel);
  if (!ordered || !ordered.textBlocks.includes(id)) return null;
  const size = spanLength(currentSpans(id), graph.assets);
  if (id === ordered.start.id) return { from: Math.min(ordered.start.pos, size), to: size };
  if (id === ordered.end.id) return { from: 0, to: Math.min(ordered.end.pos, size) };
  return { from: 0, to: size };
}

export function isBlockInCrossRange(id: string): boolean {
  const graph = state.graph;
  const sel = state.textRange;
  if (!graph || !sel) return false;
  const ordered = orderedTextRange(graph, sel);
  return ordered ? ordered.betweenRoots.includes(id) : false;
}

export function collapseTextSelection(to: 'start' | 'end'): boolean {
  const graph = state.graph;
  const sel = state.textRange;
  if (!graph || !sel) return false;
  const ordered = orderedTextRange(graph, sel);
  state.textRange = null;
  if (!ordered) return false;
  focusBlock(to === 'start' ? ordered.start : ordered.end);
  return true;
}

export function extendTextSelection(fromId: string, anchorPos: number, direction: -1 | 1): boolean {
  const graph = state.graph;
  if (!graph) return false;
  const order = textBlockOrder(graph);
  if (state.textRange) {
    const { anchor, head } = state.textRange;
    const nextId = order[order.indexOf(head.id) + direction];
    if (!nextId) return false;
    const nextPos = direction === 1 ? spanLength(currentSpans(nextId), graph.assets) : 0;
    if (nextId === anchor.id) {
      state.textRange = null;
      focusBlock({ id: anchor.id, pos: anchor.pos });
      return true;
    }
    selectTextRange(anchor, { id: nextId, pos: nextPos });
    return true;
  }
  const nextId = order[order.indexOf(fromId) + direction];
  if (!nextId) return false;
  const nextPos = direction === 1 ? 0 : spanLength(currentSpans(nextId), graph.assets);
  selectTextRange({ id: fromId, pos: anchorPos }, { id: nextId, pos: nextPos });
  return true;
}

// The fixed end of the current range; Shift-arrows and Shift-click move the other end.
let rangeAnchor = '';

// Selects the blocks from `anchor` to `head` (widened to siblings). Text editing stops, as in Notion, so keys act on the blocks.
export function selectRange(anchor: string, head: string) {
  const graph = state.graph;
  if (!graph) return;
  const range = blockRange(graph, anchor, head);
  if (range.length <= 1) {
    select(range[0] ?? anchor);
    return;
  }
  rangeAnchor = documentIndex(graph, anchor) <= documentIndex(graph, head) ? range[0]! : range.at(-1)!;
  state.range = range;
  state.selected = null;
  state.textRange = null;
  state.textSelectionScope = null;
  state.slash = null;
  state.focus = null;
  if (document.activeElement instanceof HTMLElement && document.activeElement.closest('.document')) document.activeElement.blur();
  window.getSelection()?.removeAllRanges();
}

// Where a block falls in reading order, counting containers before their contents.
function documentIndex(graph: Graph, id: string): number {
  let index = 0;
  let found = -1;
  const visit = (child: string) => {
    if (found >= 0) return;
    if (child === id) found = index;
    index++;
    graph.nodes[child]?.children?.forEach(visit);
  };
  graph.doc.children.forEach(visit);
  return found;
}

// The blocks that keys like Delete and ⌘C act on: the range, or the one selected block.
export function selectedBlocks(): string[] {
  return state.range.length ? [...state.range] : state.selected ? [state.selected] : [];
}

// The anchor for extending the selection: the range's fixed end, or the selected block.
export const selectionAnchor = () => (state.range.length ? rangeAnchor : state.selected);

// Shift-↑/↓: grows or shrinks the selection by one sibling.
export function extendSelection(direction: -1 | 1) {
  const graph = state.graph;
  const blocks = selectedBlocks();
  const anchor = selectionAnchor();
  if (!graph || !blocks.length || !anchor) return;
  const head = stepHead(graph, blocks, anchor, direction);
  if (head) selectRange(anchor, head);
}

export function selectAllBlocks() {
  const children = state.graph?.doc.children ?? [];
  if (children.length) selectRange(children[0]!, children.at(-1)!);
}

export function slashChoices(query: string): SlashChoice[] {
  return filterKinds(query, state.siteTheme.blocks);
}

// The open slash menu's text block registers how to apply a choice, so the menu can be clicked as well as driven by keys.
let slashPicker: ((kind: string) => void) | null = null;
export const setSlashPicker = (picker: (kind: string) => void) => (slashPicker = picker);
export const pickFromSlash = (kind: string) => slashPicker?.(kind);

// The text block that opened the link editor registers how to apply the address to its selection; an empty address removes the link.
let linkApplier: ((href: string, label?: string) => void) | null = null;
export function openLinkEditor(link: LinkState, apply: (href: string, label?: string) => void) {
  state.link = link;
  linkApplier = apply;
}
export function applyLink(href: string | null, label?: string) {
  const apply = linkApplier;
  state.link = null;
  linkApplier = null;
  if (href !== null) apply?.(href, label);
}

// Converts a block in place (see blocks.ts). Returns false when the conversion does not apply to this block.
export function convertBlock(
  id: string,
  kind: BlockKind,
  spans: Span[],
  options?: { language?: string; pos?: FocusTarget['pos'] },
): boolean {
  const graph = state.graph;
  const conversion = graph && turnInto(graph, id, kind, spans, options);
  if (!conversion) return false;
  pendingText.delete(id);
  state.slash = null;
  void commit(conversion.ops);
  if (conversion.focus && state.graph?.nodes[conversion.focus]) focusBlock({ id: conversion.focus, pos: options?.pos ?? 'start' });
  else if (conversion.select && state.graph?.nodes[conversion.select]) select(conversion.select);
  return true;
}

// Updates a heading's Markdown `#` level in place while keeping focus and cursor position across tag changes.
export function setHeadingLevel(id: string, level: number, spans: Span[], cursorPos: number) {
  const node = state.graph?.nodes[id];
  if (!node || node.type !== 'heading') return;
  pendingText.delete(id);
  state.focus = { id, pos: cursorPos };
  state.selected = id;
  void commit([
    { op: 'setInline', node: id, inline: spans },
    { op: 'setFields', node: id, fields: { level } },
  ]);
}

// Slash menu choice. An empty block becomes the chosen kind; a block with text keeps it and the new block goes after it.
export function chooseBlockKind(id: string, kind: string, spans: Span[]) {
  state.slash = null;
  if (kind === 'link') {
    toolbarHandlers.get(id)?.({ kind: 'link' });
    return;
  }
  if (kind === 'footnote') {
    toolbarHandlers.get(id)?.({ kind: 'footnote' });
    return;
  }
  if (kind.startsWith('contract:')) {
    const name = kind.slice('contract:'.length);
    const contract = state.siteTheme.blocks.find((b) => b.name === name);
    if (!contract || !state.graph) return;
    const conv = turnIntoContract(state.graph, id, contract, spans);
    if (!conv) return;
    pendingText.delete(id);
    void commit(conv.ops);
    if (conv.focus && state.graph?.nodes[conv.focus]) focusBlock({ id: conv.focus, pos: 'start' });
    else if (conv.select && state.graph?.nodes[conv.select]) select(conv.select);
    return;
  }
  const typedKind = kind as BlockKind;
  const empty = !plainText(spans).trim();
  const insertsAfter = new Set<BlockKind>(['separator', 'image', 'video', 'embed', 'gallery', 'group', 'repeater', 'collection', 'footnotes']);
  if (empty || insertsAfter.has(typedKind)) {
    if (!convertBlock(id, typedKind, spans)) insertKindAfter(id, typedKind);
    return;
  }
  pendingText.set(id, spans);
  insertKindAfter(id, typedKind);
}

export function convertNodeToKind(id: string, kind: BlockKind) {
  const graph = state.graph;
  const node = graph?.nodes[id];
  if (!graph || !node) return;
  const spans = TEXT_TYPES.has(node.type) ? currentSpans(id) : [];
  if (convertBlock(id, kind, spans)) return;
  insertKindAfter(id, kind);
}

export function appendParagraphAtEnd(options: { text?: string; slashAt?: { x: number; y: number } } = {}) {
  const graph = state.graph;
  if (!graph) return;
  const text = options.text ?? '';
  const fresh: GraphNode = {
    id: newNodeId(graph, 'paragraph', text),
    type: 'paragraph',
    inline: options.slashAt ? [{ text: '/' }] : text ? [{ text }] : [],
  };
  void commit([{ op: 'insert', node: fresh, parent: null, index: graph.doc.children.length }]);
  if (!state.graph?.nodes[fresh.id]) return;
  if (options.slashAt) {
    focusBlock({ id: fresh.id, pos: 1 });
    state.slash = { id: fresh.id, from: 0, query: '', x: options.slashAt.x, y: options.slashAt.y, index: 0 };
    setSlashPicker((kind) => chooseBlockKind(fresh.id, kind, []));
  } else {
    focusBlock({ id: fresh.id, pos: 'end' });
  }
}

export function openInsertPickerAfter(id: string, x: number, y: number) {
  const graph = state.graph;
  if (!graph) return;
  const { parent, list } = siblingsOf(graph, id);
  const fresh: GraphNode = { id: newNodeId(graph, 'paragraph', ''), type: 'paragraph', inline: [] };
  void commit([{ op: 'insert', node: fresh, parent, index: list.indexOf(id) + 1 }]);
  if (!state.graph?.nodes[fresh.id]) return;
  focusBlock({ id: fresh.id, pos: 'start' });
  state.slash = { id: fresh.id, from: 0, query: '', x, y, index: 0 };
  setSlashPicker((kind) => chooseBlockKind(fresh.id, kind, []));
}

function insertKindAfter(id: string, kind: BlockKind) {
  const graph = state.graph;
  if (!graph) return;
  const { parent, list } = siblingsOf(graph, id);
  const fresh: GraphNode = { id: newNodeId(graph, 'paragraph', ''), type: 'paragraph', inline: [] };
  void commit([{ op: 'insert', node: fresh, parent, index: list.indexOf(id) + 1 }]);
  if (!state.graph?.nodes[fresh.id]) return;
  if (kind === 'paragraph' || !convertBlock(fresh.id, kind, [])) focusBlock({ id: fresh.id, pos: 'start' });
}

// Enter: the text after the cursor becomes a new block after this one. Enter in an empty list item ends the list instead.
export function splitBlock(id: string, before: Span[], after: Span[]) {
  const graph = state.graph;
  const node = graph?.nodes[id];
  if (!graph || !node) return;
  if (node.type === 'listItem' && !plainText(before) && !plainText(after) && convertBlock(id, 'paragraph', [])) return;
  const type = node.type === 'heading' || node.type === 'pullquote' ? 'paragraph' : node.type;
  const fresh: GraphNode = { id: newNodeId(graph, type, plainText(after)), type, inline: after };
  const { parent, list } = siblingsOf(graph, id);
  pendingText.set(id, before);
  void commit([{ op: 'insert', node: fresh, parent, index: list.indexOf(id) + 1 }]);
  if (state.graph?.nodes[fresh.id]) focusBlock({ id: fresh.id, pos: 'start' });
}

// Backspace at the start: join this block's text onto the previous text block and remove this one.
export function mergeWithPrevious(id: string, spans: Span[]): boolean {
  const graph = state.graph;
  if (!graph) return false;
  const { list } = siblingsOf(graph, id);
  const previous = graph.nodes[list[list.indexOf(id) - 1] ?? ''];
  if (!previous || !TEXT_TYPES.has(previous.type) || graph.nodes[id]?.children?.length) return false;
  const head = currentSpans(previous.id);
  const joinAt = head.reduce((size, span) => size + ('text' in span ? span.text.length : 1), 0);
  pendingText.delete(id);
  void commit([
    { op: 'setInline', node: previous.id, inline: [...head, ...spans] },
    { op: 'delete', node: id },
  ]);
  focusBlock({ id: previous.id, pos: joinAt });
  return true;
}

// Moves focus to the neighbouring text block in document order.
export function focusNeighbour(id: string, direction: -1 | 1) {
  const order = textBlocksInOrder();
  const next = order[order.indexOf(id) + direction];
  if (next) focusBlock({ id: next, pos: direction === 1 ? 'start' : 'end' });
}

function textBlocksInOrder(): string[] {
  const graph = state.graph;
  if (!graph) return [];
  const out: string[] = [];
  const visit = (id: string) => {
    const node = graph.nodes[id];
    if (!node) return;
    if (TEXT_TYPES.has(node.type) || node.type === 'code') out.push(id);
    node.children?.forEach(visit);
  };
  graph.doc.children.forEach(visit);
  return out;
}

function withReorderedFootnotes(baseOps: Op[]): Op[] {
  const graph = state.graph;
  if (!graph) return baseOps;
  const live = withPendingText(graph);
  const simulated = baseOps.length ? applyLocal(live, baseOps) : live;
  const extra = renumberFootnoteOps(simulated);
  return extra.length ? [...baseOps, ...extra] : baseOps;
}

export function renumberFootnoteOps(graph: Graph): Op[] {
  const footnoteNodes = Object.values(graph.nodes).filter((n) => n.type === 'footnotes');
  if (!footnoteNodes.length) return [];

  // Walk reading order (excluding footnote bodies) to number refs by first appearance.
  const orderedRefIds: string[] = [];
  const seenRefs = new Set<string>();
  const scanNodes: string[] = [];
  const scanSpans = (spans: Span[] | undefined) => {
    if (!Array.isArray(spans)) return;
    for (const span of spans) {
      if (span.type === 'footnoteRef' && !seenRefs.has(span.note)) {
        seenRefs.add(span.note);
        orderedRefIds.push(span.note);
      }
    }
  };
  const visit = (id: string) => {
    const node = graph.nodes[id];
    if (!node || node.type === 'footnotes' || node.type === 'footnote') return;
    scanNodes.push(id);
    for (const field of ['inline', 'caption', 'citation'] as const) {
      scanSpans(node[field] as Span[] | undefined);
    }
    if (node.type === 'table') {
      for (const sec of ['head', 'body', 'foot'] as const) {
        const rows = node[sec] as TableRow[] | undefined;
        rows?.forEach((r) => r.cells?.forEach((c) => scanSpans(c.inline)));
      }
    }
    node.children?.forEach(visit);
  };
  graph.doc.children.forEach(visit);

  const ops: Op[] = [];
  const allKnownIds: string[] = [...orderedRefIds];
  for (const fnBlock of footnoteNodes) {
    for (const childId of fnBlock.children ?? []) {
      if (!seenRefs.has(childId) && !allKnownIds.includes(childId)) allKnownIds.push(childId);
    }
    for (const note of (fnBlock.notes as FootnoteItem[] | undefined) ?? []) {
      if (!seenRefs.has(note.id) && !allKnownIds.includes(note.id)) allKnownIds.push(note.id);
    }
  }
  const numberById = new Map<string, number>();
  allKnownIds.forEach((id, i) => numberById.set(id, i + 1));

  for (const id of scanNodes) {
    const node = graph.nodes[id]!;
    for (const field of ['inline', 'caption', 'citation'] as const) {
      const spans = node[field] as Span[] | undefined;
      if (!Array.isArray(spans) || !spans.some((s) => s.type === 'footnoteRef')) continue;
      let changed = false;
      const nextSpans = spans.map((span) => {
        if (span.type !== 'footnoteRef') return span;
        const expected = String(numberById.get(span.note) ?? 1);
        if (span.label === expected) return span;
        changed = true;
        return { ...span, label: expected };
      });
      if (!changed) continue;
      if (field === 'inline') {
        pendingText.delete(id);
        ops.push({ op: 'setInline', node: id, inline: nextSpans });
      } else {
        ops.push({ op: 'setFields', node: id, fields: { [field]: nextSpans } });
      }
    }
    if (node.type === 'table') {
      const tablePatch: Record<string, TableRow[]> = {};
      for (const sec of ['head', 'body', 'foot'] as const) {
        const rows = node[sec] as TableRow[] | undefined;
        if (!Array.isArray(rows)) continue;
        let secChanged = false;
        const nextRows = rows.map((row) => ({
          ...row,
          cells: row.cells.map((cell) => {
            if (!cell.inline.some((s) => s.type === 'footnoteRef')) return cell;
            let cellChanged = false;
            const nextInline = cell.inline.map((span) => {
              if (span.type !== 'footnoteRef') return span;
              const expected = String(numberById.get(span.note) ?? 1);
              if (span.label === expected) return span;
              cellChanged = true;
              return { ...span, label: expected };
            });
            if (!cellChanged) return cell;
            secChanged = true;
            return { ...cell, inline: nextInline };
          }),
        }));
        if (secChanged) tablePatch[sec] = nextRows;
      }
      if (Object.keys(tablePatch).length) ops.push({ op: 'setFields', node: id, fields: tablePatch });
    }
  }

  for (const fnBlock of footnoteNodes) {
    if (fnBlock.children?.length) {
      const targetOrder = allKnownIds.filter((id) => fnBlock.children!.includes(id));
      const simulated = [...fnBlock.children];
      targetOrder.forEach((id, targetIdx) => {
        const curIdx = simulated.indexOf(id);
        if (curIdx !== -1 && curIdx !== targetIdx) {
          simulated.splice(curIdx, 1);
          simulated.splice(targetIdx, 0, id);
          ops.push({ op: 'move', node: id, parent: fnBlock.id, index: targetIdx });
        }
      });
    } else if (Array.isArray(fnBlock.notes) && fnBlock.notes.length > 1) {
      const existingNotes = fnBlock.notes as FootnoteItem[];
      const byId = new Map(existingNotes.map((n) => [n.id, n]));
      const nextNotes = allKnownIds.map((id) => byId.get(id)).filter((n): n is FootnoteItem => Boolean(n));
      if (nextNotes.length === existingNotes.length && nextNotes.some((n, i) => n.id !== existingNotes[i]!.id)) {
        ops.push({ op: 'setFields', node: fnBlock.id, fields: { notes: nextNotes } });
      }
    }
  }

  return ops;
}

export function moveBy(id: string, delta: -1 | 1) {
  const graph = state.graph;
  if (!graph) return;
  const { parent, list } = siblingsOf(graph, id);
  const index = list.indexOf(id) + delta;
  if (index < 0 || index >= list.length) return;
  return commit(withReorderedFootnotes([{ op: 'move', node: id, parent, index }]));
}

// ⌘⇧↑/↓ on a range: the sibling just past the range moves to its other side, which shifts the whole range by one.
export function moveSelectionBy(delta: -1 | 1) {
  const graph = state.graph;
  const blocks = selectedBlocks();
  if (!graph || !blocks.length) return;
  if (blocks.length === 1) return moveBy(blocks[0]!, delta);
  const { parent, list } = siblingsOf(graph, blocks[0]!);
  const first = list.indexOf(blocks[0]!);
  const last = list.indexOf(blocks.at(-1)!);
  const neighbour = list[delta === -1 ? first - 1 : last + 1];
  if (!neighbour) return;
  return commit(withReorderedFootnotes([{ op: 'move', node: neighbour, parent, index: delta === -1 ? last : first }]));
}

// Drag and drop: place `id` before or after `target`, in the target's parent.
export function moveNextTo(id: string, target: string, after: boolean) {
  const graph = state.graph;
  if (!graph || id === target || isInside(graph, target, id)) return;
  const { parent, list } = siblingsOf(graph, target);
  const without = list.filter((sibling) => sibling !== id);
  return commit(withReorderedFootnotes([{ op: 'move', node: id, parent, index: without.indexOf(target) + (after ? 1 : 0) }]));
}

function isInside(graph: Graph, id: string, ancestor: string): boolean {
  for (let node = graph.nodes[id]; node?.parent; node = graph.nodes[node.parent]) {
    if (node.parent === ancestor) return true;
  }
  return false;
}

export function deleteBlock(id: string) {
  const graph = state.graph;
  if (!graph) return;
  const order = textBlocksInOrder();
  const neighbour = order[order.indexOf(id) - 1] ?? order[order.indexOf(id) + 1];
  dropPendingInside(graph, [id]);
  void commit(withReorderedFootnotes([{ op: 'delete', node: id }]));
  select(neighbour && state.graph?.nodes[neighbour] ? neighbour : null);
}

// Unsent typing in blocks that are about to be deleted would otherwise be sent for blocks that no longer exist.
function dropPendingInside(graph: Graph, ids: string[]) {
  const visit = (id: string) => {
    pendingText.delete(id);
    graph.nodes[id]?.children?.forEach(visit);
  };
  ids.forEach(visit);
}

// Deletes the selected blocks and selects the block that now takes their place.
export function deleteSelection() {
  const graph = state.graph;
  const blocks = selectedBlocks();
  if (!graph || !blocks.length) return;
  if (blocks.length === 1) return deleteBlock(blocks[0]!);
  const { list } = siblingsOf(graph, blocks[0]!);
  const neighbour = list[list.indexOf(blocks.at(-1)!) + 1] ?? list[list.indexOf(blocks[0]!) - 1] ?? null;
  dropPendingInside(graph, blocks);
  void commit(withReorderedFootnotes(blocks.map((node) => ({ op: 'delete', node }))));
  select(neighbour);
}

// ⌘C and ⌘X on selected blocks: the blocks as graph JSON for pasting back into tailless, plus Markdown and HTML for other apps.
export function copySelection(data: DataTransfer, cut: boolean): boolean {
  const graph = state.graph;
  if (!graph) return false;
  if (state.textRange) {
    const live = withPendingText(graph);
    const fragment = crossBlockFragmentOf(live, state.textRange);
    if (!fragment) return false;
    data.setData(FRAGMENT_TYPE, JSON.stringify(fragment));
    data.setData('text/plain', toMarkdown(fragment));
    data.setData('text/html', toHtml(fragment));
    note(`${cut ? 'Cut' : 'Copied'} text across blocks`);
    if (cut) replaceTextSelection([]);
    return true;
  }
  const blocks = selectedBlocks();
  if (!blocks.length) return false;
  const fragment = fragmentOf(withPendingText(graph), blocks);
  data.setData(FRAGMENT_TYPE, JSON.stringify(fragment));
  data.setData('text/plain', toMarkdown(fragment));
  data.setData('text/html', toHtml(fragment));
  note(`${cut ? 'Cut' : 'Copied'} ${blocks.length === 1 ? 'a block' : `${blocks.length} blocks`}`);
  if (cut) deleteSelection();
  return true;
}

export function replaceTextSelection(replacement: Span[] = []): boolean {
  const graph = state.graph;
  const sel = state.textRange;
  if (!graph || !sel) return false;
  const live = withPendingText(graph);
  const plan = replaceCrossBlockTextOps(live, sel, replacement);
  if (!plan) return false;
  const ordered = orderedTextRange(live, sel);
  if (ordered) {
    dropPendingInside(live, ordered.betweenRoots);
    ordered.textBlocks.slice(1).forEach((id) => pendingText.delete(id));
  }
  pendingText.delete(plan.focusId);
  state.textRange = null;
  void commit(plan.ops);
  focusBlock({ id: plan.focusId, pos: plan.cursorPos });
  return true;
}

export function splitTextSelection(): boolean {
  const graph = state.graph;
  const sel = state.textRange;
  if (!graph || !sel) return false;
  const live = withPendingText(graph);
  const ordered = orderedTextRange(live, sel);
  if (!ordered) return false;
  const startNode = live.nodes[ordered.start.id];
  const endNode = live.nodes[ordered.end.id];
  if (!startNode || !endNode) return false;
  const prefix = sliceSpans(startNode.inline ?? [], 0, ordered.start.pos, live.assets);
  const endSize = spanLength(endNode.inline ?? [], live.assets);
  const suffix = sliceSpans(endNode.inline ?? [], ordered.end.pos, endSize, live.assets);
  const plan = replaceCrossBlockTextOps(live, sel, []);
  if (!plan) return false;
  const { parent, list } = siblingsOf(live, ordered.start.id);
  const type = startNode.type === 'heading' ? 'paragraph' : startNode.type;
  const fresh: GraphNode = { id: newNodeId(live, type, plainText(suffix)), type, inline: suffix };
  const ops: Op[] = [
    ...plan.ops.map((op) => (op.op === 'setInline' && op.node === ordered.start.id ? { ...op, inline: prefix } : op)),
    { op: 'insert', node: fresh, parent, index: list.indexOf(ordered.start.id) + 1 },
  ];
  ordered.betweenRoots.forEach((id) => dropPendingInside(live, [id]));
  ordered.textBlocks.forEach((id) => pendingText.delete(id));
  state.textRange = null;
  void commit(ops);
  focusBlock({ id: fresh.id, pos: 'start' });
  return true;
}

export function pasteOverTextSelection(data: DataTransfer, fragment: Fragment | null): boolean {
  const graph = state.graph;
  const sel = state.textRange;
  if (!graph || !sel) return false;
  const live = withPendingText(graph);
  const ordered = orderedTextRange(live, sel);
  if (!ordered) return false;
  if (!fragment) {
    const text = data.getData('text/plain');
    if (!text) return false;
    const lines = text.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '').split(/\n+/);
    if (lines.length <= 1) return replaceTextSelection([{ text }]);
    const startNode = live.nodes[ordered.start.id];
    const endNode = live.nodes[ordered.end.id];
    if (!startNode || !endNode) return false;
    const prefix = sliceSpans(startNode.inline ?? [], 0, ordered.start.pos, live.assets);
    const suffix = sliceSpans(endNode.inline ?? [], ordered.end.pos, spanLength(endNode.inline ?? [], live.assets), live.assets);
    const plan = replaceCrossBlockTextOps(live, sel, []);
    if (!plan) return false;
    const { parent, list } = siblingsOf(live, ordered.start.id);
    const type = startNode.type === 'listItem' ? 'listItem' : 'paragraph';
    const taken = new Set<string>();
    const inserts: Op[] = [];
    const lastText = lines.at(-1)!;
    lines.slice(1).forEach((line, i) => {
      const inline: Span[] = i === lines.length - 2 ? [...(line ? [{ text: line }] : []), ...suffix] : line ? [{ text: line }] : [];
      const fresh: GraphNode = { id: newNodeId(live, type, line, taken), type, inline };
      inserts.push({ op: 'insert', node: fresh, parent, index: list.indexOf(ordered.start.id) + 1 + i });
    });
    const firstInline = [...prefix, ...(lines[0] ? [{ text: lines[0] }] : [])];
    const ops = [
      ...plan.ops.map((op) => (op.op === 'setInline' && op.node === ordered.start.id ? { ...op, inline: firstInline } : op)),
      ...inserts,
    ];
    ordered.betweenRoots.forEach((id) => dropPendingInside(live, [id]));
    ordered.textBlocks.forEach((id) => pendingText.delete(id));
    state.textRange = null;
    void commit(ops);
    const last = inserts.at(-1) as Extract<Op, { op: 'insert' }>;
    if (state.graph?.nodes[last.node.id]) focusBlock({ id: last.node.id, pos: lastText.length });
    return true;
  }
  const startNode = live.nodes[ordered.start.id];
  const endNode = live.nodes[ordered.end.id];
  if (!startNode || !endNode) return false;
  const prefix = sliceSpans(startNode.inline ?? [], 0, ordered.start.pos, live.assets);
  const suffix = sliceSpans(endNode.inline ?? [], ordered.end.pos, spanLength(endNode.inline ?? [], live.assets), live.assets);
  const plan = replaceCrossBlockTextOps(live, sel, []);
  if (!plan) return false;
  const afterDelete = applyLocal(live, plan.ops);
  const { parent, list } = siblingsOf(afterDelete, ordered.start.id);
  const emptyStart = !plainText(prefix).trim() && !plainText(suffix).trim();
  const at = emptyStart || !plainText(prefix).trim() ? list.indexOf(ordered.start.id) : list.indexOf(ordered.start.id) + 1;
  const { ops: pasteIn, roots } = pasteOps(afterDelete, fragment, parent, at);
  const ops: Op[] = [...plan.ops];
  if (emptyStart) {
    ops.push({ op: 'delete', node: ordered.start.id }, ...pasteIn);
  } else if (!plainText(prefix).trim()) {
    ops[0] = { op: 'setInline', node: ordered.start.id, inline: suffix };
    ops.push(...pasteIn);
  } else {
    ops[0] = { op: 'setInline', node: ordered.start.id, inline: prefix };
    ops.push(...pasteIn);
    if (plainText(suffix).trim()) {
      const type = startNode.type === 'heading' ? 'paragraph' : startNode.type;
      const tail: GraphNode = { id: newNodeId(afterDelete, type, plainText(suffix)), type, inline: suffix };
      ops.push({ op: 'insert', node: tail, parent, index: at + roots.length });
    }
  }
  ordered.betweenRoots.forEach((id) => dropPendingInside(live, [id]));
  ordered.textBlocks.forEach((id) => pendingText.delete(id));
  state.textRange = null;
  void commit(ops);
  const last = roots.at(-1);
  if (last && roots.length === 1 && TEXT_TYPES.has(state.graph?.nodes[last]?.type ?? '')) focusBlock({ id: last, pos: 'end' });
  else if (last && roots.length === 1) select(last);
  else if (roots.length > 1) selectRange(roots[0]!, last!);
  return true;
}

// Pastes copied blocks after `id`, or in its place when it is an empty paragraph. Pasting into the middle of a text block splits it around the blocks.
export function pasteFragment(id: string, fragment: Fragment, before?: Span[], after?: Span[]) {
  const graph = state.graph;
  const node = graph?.nodes[id];
  if (!graph || !node || !fragment.roots.length) return;
  const { parent, list } = siblingsOf(graph, id);
  const index = list.indexOf(id);
  const head = before ?? currentSpans(id);
  const tail = after ?? [];
  const emptyBlock = TEXT_TYPES.has(node.type) && !node.children?.length && !plainText(head).trim() && !plainText(tail).trim();
  const at = emptyBlock || (before && !plainText(head).trim()) ? index : index + 1;
  const { ops, roots } = pasteOps(graph, fragment, parent, at);
  const extra: Op[] = [];
  if (emptyBlock) {
    pendingText.delete(id);
    extra.push({ op: 'delete', node: id });
  } else if (before) {
    if (!plainText(head).trim()) pendingText.set(id, tail);
    else {
      pendingText.set(id, head);
      if (plainText(tail).trim()) {
        const type = node.type === 'heading' ? 'paragraph' : node.type;
        const rest: GraphNode = { id: newNodeId(graph, type, plainText(tail)), type, inline: tail };
        extra.push({ op: 'insert', node: rest, parent, index: at + roots.length });
      }
    }
  }
  void commit([...ops, ...extra]);
  const last = roots.at(-1)!;
  if (roots.length === 1 && TEXT_TYPES.has(state.graph?.nodes[last]?.type ?? '')) focusBlock({ id: last, pos: 'end' });
  else if (roots.length === 1) select(last);
  else selectRange(roots[0]!, last);
}

// Pasting several lines of plain text into a text block: the first line joins the text before the cursor, the last line the text after it, and each line between becomes its own block.
export function pasteLines(id: string, before: Span[], after: Span[], lines: string[]) {
  const graph = state.graph;
  const node = graph?.nodes[id];
  if (!graph || !node || lines.length < 2) return;
  const { parent, list } = siblingsOf(graph, id);
  const type = node.type === 'listItem' ? 'listItem' : 'paragraph';
  const taken = new Set<string>();
  const ops: Op[] = [];
  const lastText = lines.at(-1)!;
  lines.slice(1).forEach((line, i) => {
    const inline: Span[] = i === lines.length - 2 ? [...(line ? [{ text: line }] : []), ...after] : line ? [{ text: line }] : [];
    const fresh: GraphNode = { id: newNodeId(graph, type, line, taken), type, inline };
    ops.push({ op: 'insert', node: fresh, parent, index: list.indexOf(id) + 1 + i });
  });
  pendingText.set(id, [...before, ...(lines[0] ? [{ text: lines[0] }] : [])]);
  void commit(ops);
  const last = ops.at(-1) as Extract<Op, { op: 'insert' }>;
  if (state.graph?.nodes[last.node.id]) focusBlock({ id: last.node.id, pos: lastText.length });
}

// Pasting while blocks are selected (not editing text): copied blocks or lines of text go after the selection.
export function pasteAfterSelection(data: DataTransfer, fragment: Fragment | null): boolean {
  const graph = state.graph;
  const blocks = selectedBlocks();
  if (!graph || !blocks.length) return false;
  const target = blocks.at(-1)!;
  if (fragment) {
    pasteFragment(target, fragment);
    return true;
  }
  const lines = data
    .getData('text/plain')
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .filter((line) => line.trim());
  if (!lines.length) return false;
  const { parent, list } = siblingsOf(graph, target);
  const taken = new Set<string>();
  const roots = lines.map((line) => ({ id: newNodeId(graph, 'paragraph', line, taken), type: 'paragraph', inline: [{ text: line }] }) as GraphNode);
  void commit(roots.map((node, i) => ({ op: 'insert', node, parent, index: list.indexOf(target) + 1 + i })));
  if (roots.length === 1) focusBlock({ id: roots[0]!.id, pos: 'end' });
  else selectRange(roots[0]!.id, roots.at(-1)!.id);
  return true;
}

export function insertParagraphAfter(id: string) {
  const graph = state.graph;
  if (!graph) return;
  const { parent, list } = siblingsOf(graph, id);
  const fresh: GraphNode = { id: newNodeId(graph, 'paragraph', ''), type: 'paragraph', inline: [] };
  void commit([{ op: 'insert', node: fresh, parent, index: list.indexOf(id) + 1 }]);
  focusBlock({ id: fresh.id, pos: 'start' });
}

// Tab in a list item: it becomes the last child of the item above, in that item's nested list (created when missing). Returns false when there is no item above.
export function indentItem(id: string, cursor: number): boolean {
  const graph = state.graph;
  const node = graph?.nodes[id];
  if (!graph || node?.type !== 'listItem' || !node.parent) return false;
  const { list } = siblingsOf(graph, id);
  const above = graph.nodes[list[list.indexOf(id) - 1] ?? ''];
  if (!above) return false;
  const nested = graph.nodes[above.children?.[above.children.length - 1] ?? ''];
  const ops: Op[] = [...takePending()];
  let target = nested?.type === 'list' ? nested.id : '';
  if (!target) {
    target = newNodeId(graph, 'list', '');
    const fresh: GraphNode = { id: target, type: 'list', children: [] };
    if (graph.nodes[node.parent]?.ordered) fresh.ordered = true;
    ops.push({ op: 'insert', node: fresh, parent: above.id, index: above.children?.length ?? 0 });
  }
  ops.push({ op: 'move', node: id, parent: target, index: graph.nodes[target]?.children?.length ?? 0 });
  void send(ops);
  focusBlock({ id, pos: cursor });
  return true;
}

// Shift-Tab in a nested list item: it moves out to just after the item that contained it, and an emptied nested list is removed.
export function outdentItem(id: string, cursor: number): boolean {
  const graph = state.graph;
  const node = graph?.nodes[id];
  const list = node?.parent ? graph?.nodes[node.parent] : undefined;
  const owner = list?.parent ? graph?.nodes[list.parent] : undefined;
  if (!graph || !node || !list || owner?.type !== 'listItem') return false;
  const outer = siblingsOf(graph, owner.id);
  const items = list.children ?? [];
  // As in Notion, the items below this one come along and become its own nested items.
  const followers = items.slice(items.indexOf(id) + 1);
  const ops: Op[] = [...takePending(), { op: 'move', node: id, parent: outer.parent, index: outer.list.indexOf(owner.id) + 1 }];
  if (followers.length) {
    const nested = graph.nodes[node.children?.at(-1) ?? ''];
    let target = nested?.type === 'list' ? nested.id : '';
    let at = nested?.children?.length ?? 0;
    if (!target) {
      target = newNodeId(graph, 'list', '');
      const fresh: GraphNode = { id: target, type: 'list', children: [] };
      if (list.ordered) fresh.ordered = true;
      ops.push({ op: 'insert', node: fresh, parent: id, index: node.children?.length ?? 0 });
      at = 0;
    }
    followers.forEach((follower, i) => ops.push({ op: 'move', node: follower, parent: target, index: at + i }));
  }
  // The nested list goes when nothing is left in it.
  if (items.indexOf(id) === 0) ops.push({ op: 'delete', node: list.id });
  void send(ops);
  focusBlock({ id, pos: cursor });
  return true;
}

export function setTitle(title: string) {
  const graph = state.graph;
  if (!graph || title === graph.doc.title) return;
  void commit([{ op: 'setDoc', fields: { title } }]);
  const listed = state.docs.find((doc) => doc.path === state.path);
  if (listed) listed.title = title;
  // A new document takes its file name, slug and ID from its first real title.
  const named = /[\p{L}\p{N}]/u.test(title) && title.trim().toLowerCase() !== 'untitled';
  if (named && /^untitled(-\d+)?$/.test(graph.doc.slug)) renameDocument(state.path, title);
}

// Renames the file in the save queue, after every save queued before it, so no save is sent to the old name.
function renameDocument(queuedFor: string, slug: string) {
  queue = queue.then(async () => {
    const api = await backend;
    const from = currentPath(queuedFor);
    try {
      const { path: to } = await api.rename(from, slug);
      renamedPaths.set(from, to);
      const loaded = await api.read(to);
      // The rename changes the doc's slug and ID; undo steps are worked out from here, so undoing a later edit does not undo the rename.
      confirmed = loaded.graph;
      state.revision = loaded.revision;
      ownRevisions.add(loaded.revision);
      const listed = state.docs.find((doc) => doc.path === from);
      if (listed) Object.assign(listed, { path: to, slug: loaded.graph.doc.slug });
      if (state.path !== from || !state.graph) return;
      state.path = to;
      remember('tailless.path', to);
      state.graph = { ...state.graph, doc: { ...state.graph.doc, id: loaded.graph.doc.id, slug: loaded.graph.doc.slug } };
      stopWatching?.();
      stopWatching = await api.watch(to, onOutsideChange);
    } catch (error) {
      state.error = `Could not rename the file: ${(error as Error).message}`;
    }
  });
}

export function setImageSource(id: string, src: string) {
  const graph = state.graph;
  if (!graph || !src) return;
  const name = src.split(/[?#]/)[0]!.split('/').pop() ?? '';
  const base = `asset-${name.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'image'}`;
  let assetId = base;
  for (let n = 2; graph.assets[assetId]; n++) assetId = `${base}-${n}`;
  void commit([
    { op: 'setAsset', id: assetId, asset: { src, alt: '' } },
    { op: 'setFields', node: id, fields: { asset: assetId } },
  ]);
}

export function updateAsset(assetId: string, fields: Record<string, unknown>) {
  const asset = state.graph?.assets[assetId];
  if (!asset) return;
  const { id: _id, ...current } = asset;
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === '') delete next[key];
    else next[key] = value;
  }
  if (!next.src) return;
  void commit([{ op: 'setAsset', id: assetId, asset: next }]);
}

export function setFields(id: string, fields: Record<string, unknown>) {
  return commit([{ op: 'setFields', node: id, fields }]);
}

export function setStyle(id: string, key: string, value: unknown) {
  const style = { ...((state.graph?.nodes[id]?.style as Record<string, unknown>) ?? {}) };
  if (value === '' || value === null || value === undefined) delete style[key];
  else style[key] = value;
  return setFields(id, { style: Object.keys(style).length ? style : null });
}

export function mediaSrc(src?: string): string {
  return resolveMediaSrc(state.dir, src ?? '');
}

export type ToolbarAction =
  | { kind: 'mark'; mark: string; className?: string }
  | { kind: 'link' }
  | { kind: 'footnote' }
  | { kind: 'inlineImage'; src: string; assetId?: string };

const toolbarHandlers = new Map<string, (action: ToolbarAction) => void>();
export function registerToolbarHandler(id: string, handler: (action: ToolbarAction) => void) {
  toolbarHandlers.set(id, handler);
}
export function unregisterToolbarHandler(id: string) {
  toolbarHandlers.delete(id);
}
export function runToolbarAction(action: ToolbarAction) {
  const id = state.toolbar?.id;
  if (id) toolbarHandlers.get(id)?.(action);
}

export function insertNoteAtCursor(blockId?: string) {
  const id = blockId ?? state.textSelectionScope?.id ?? state.selected;
  if (id) toolbarHandlers.get(id)?.({ kind: 'footnote' });
}

export function findFootnotesNodeId(): string | undefined {
  const graph = state.graph;
  if (!graph) return undefined;
  return Object.values(graph.nodes).find((n) => n.type === 'footnotes')?.id;
}

// Group a contiguous selection in one store transaction so its order and node references survive.
export function canGroupBlocks(ids: string[]) {
  const graph = state.graph;
  if (!graph || !ids.length || !graph.nodes[ids[0]!]) return false;
  const { parent, list } = siblingsOf(graph, ids[0]!);
  if (parent && !['group', 'quote', 'details', 'accordionItem'].includes(graph.nodes[parent]!.type)) return false;
  const start = list.indexOf(ids[0]!);
  return start >= 0 && ids.every((id, i) => list[start + i] === id);
}

export function groupBlocks(ids: string[]) {
  const graph = state.graph;
  if (!graph || !canGroupBlocks(ids)) return;
  const { parent, list } = siblingsOf(graph, ids[0]!);
  const id = newNodeId(graph, 'group', '');
  const ops: Op[] = [{ op: 'insert', node: { id, type: 'group', children: [] }, parent, index: list.indexOf(ids[0]!) }];
  ids.forEach((node, index) => ops.push({ op: 'move', node, parent: id, index }));
  void commit(ops);
  select(id);
}

export async function saveGroupAsBlockContract(nodeId: string, contract: SiteBlockContract) {
  const api = await backend;
  state.error = '';
  try {
    const saved = await api.saveBlockContract(state.siteThemeDir || undefined, state.dir || undefined, contract);
    state.siteTheme = saved;
    if (saved.dir) state.siteThemeDir = saved.dir;
    const node = state.graph?.nodes[nodeId];
    if (node) {
      const existingFields = ((node.fields as Record<string, unknown>) ?? {});
      const nextFields: Record<string, unknown> = { ...existingFields };
      for (const f of contract.fields) {
        if (!(f.key in nextFields)) {
          nextFields[f.key] = f.type === 'boolean' ? false : '';
        }
      }
      await setFields(nodeId, { contract: contract.name, fields: nextFields });
    }
    note(`Saved block contract "${contract.label || contract.name}"`);
  } catch (error) {
    state.error = `Could not save block contract: ${(error as Error).message}`;
  }
}

export function blockContractFor(node?: GraphNode): SiteBlockContract | undefined {
  if (!node || node.type !== 'group' || typeof node.contract !== 'string' || !node.contract.trim()) return undefined;
  return state.siteTheme.blocks.find((b) => b.name === node.contract);
}

export function setContractField(nodeId: string, key: string, value: unknown) {
  const node = state.graph?.nodes[nodeId];
  if (!node) return;
  const fields = { ...((node.fields as Record<string, unknown>) ?? {}) };
  if (value === null || value === undefined || value === '') delete fields[key];
  else fields[key] = value;
  void setFields(nodeId, { fields });
}

export function setRepeaterView(nodeId: string, view: 'list' | 'grid' | 'specs' | 'tabs') {
  void setFields(nodeId, { view });
}

export function addRepeaterItem(nodeId: string) {
  const node = state.graph?.nodes[nodeId];
  if (!node || node.type !== 'repeater') return;
  const fields = (Array.isArray(node.fields) ? node.fields : []) as SiteFieldDef[];
  const row: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.type === 'boolean') row[f.key] = false;
    else if (f.type === 'text' || f.type === 'date' || f.type === 'select') row[f.key] = '';
  }
  const items = Array.isArray(node.items) ? [...(node.items as Record<string, unknown>[]), row] : [row];
  void setFields(nodeId, { items });
}

export function removeRepeaterItem(nodeId: string, index: number) {
  const node = state.graph?.nodes[nodeId];
  if (!node || node.type !== 'repeater') return;
  const items = Array.isArray(node.items) ? [...(node.items as Record<string, unknown>[])] : [];
  items.splice(index, 1);
  void setFields(nodeId, { items });
}

export function moveRepeaterItem(nodeId: string, index: number, delta: number) {
  const node = state.graph?.nodes[nodeId];
  if (!node || node.type !== 'repeater') return;
  const items = Array.isArray(node.items) ? [...(node.items as Record<string, unknown>[])] : [];
  const next = index + delta;
  if (next < 0 || next >= items.length) return;
  const [picked] = items.splice(index, 1);
  items.splice(next, 0, picked!);
  void setFields(nodeId, { items });
}

export function setRepeaterItemField(nodeId: string, index: number, key: string, value: unknown) {
  const node = state.graph?.nodes[nodeId];
  if (!node || node.type !== 'repeater') return;
  const items = Array.isArray(node.items) ? (node.items as Record<string, unknown>[]).map((item) => ({ ...item })) : [];
  const row = items[index];
  if (!row) return;
  if (value === null || value === undefined || value === '') delete row[key];
  else row[key] = value;
  void setFields(nodeId, { items });
}

export function addRepeaterFieldDef(nodeId: string, def: SiteFieldDef) {
  const node = state.graph?.nodes[nodeId];
  if (!node || node.type !== 'repeater') return;
  const key = def.key.trim().replace(/[^a-zA-Z0-9_-]+/g, '');
  if (!key) return;
  const fields = Array.isArray(node.fields) ? [...(node.fields as SiteFieldDef[])] : [];
  if (fields.some((f) => f.key === key)) return;
  fields.push({ ...def, key, label: def.label.trim() || key });
  void setFields(nodeId, { fields });
}

export function removeRepeaterFieldDef(nodeId: string, key: string) {
  const node = state.graph?.nodes[nodeId];
  if (!node || node.type !== 'repeater') return;
  const fields = (Array.isArray(node.fields) ? (node.fields as SiteFieldDef[]) : []).filter((f) => f.key !== key);
  const items = (Array.isArray(node.items) ? (node.items as Record<string, unknown>[]) : []).map((row) => {
    const next = { ...row };
    delete next[key];
    return next;
  });
  void setFields(nodeId, { fields, items });
}

export function docInternalUrl(doc: DocumentSummary): string {
  if (doc.kind === 'page') return doc.slug === 'home' ? '/' : `/${doc.slug}/`;
  if (doc.kind === 'caseStudy' || doc.kind === 'case-study') return `/case-studies/${doc.slug}`;
  return `/writing/${doc.slug}`;
}

export function duplicateBlocks(ids = selectedBlocks()) {
  const graph = state.graph;
  if (!graph || !ids.length) return;
  const live = withPendingText(graph);
  const fragment = fragmentOf(live, ids);
  const target = ids.at(-1)!;
  const { parent, list } = siblingsOf(live, target);
  const { ops, roots } = pasteOps(live, fragment, parent, list.indexOf(target) + 1);
  void commit(ops);
  if (roots.length === 1) select(roots[0]!);
  else if (roots.length > 1) selectRange(roots[0]!, roots.at(-1)!);
}

function makeAssetId(graph: Graph, hint: string, fallback = 'media'): string {
  const base = `asset-${hint.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || fallback}`;
  let id = base;
  for (let n = 2; graph.assets[id]; n++) id = `${base}-${n}`;
  return id;
}

export async function uploadMediaFile(
  file: File,
  target: { kind: 'node'; id: string } | { kind: 'gallery'; id: string } | { kind: 'featured' } | { kind: 'inlineImage'; blockId: string },
) {
  if (!state.dir || !state.graph) return;
  const api = await backend;
  try {
    const imported = await api.importMedia(state.dir, file);
    const graph = state.graph;
    const existing = Object.values(graph.assets).find((a) => a.src === imported.src);
    const assetId = existing?.id ?? (graph.assets[imported.asset_id] ? makeAssetId(graph, file.name) : imported.asset_id);
    const ops: Op[] = [];
    if (!existing) {
      const asset: Record<string, unknown> = { src: imported.src, alt: '' };
      if (imported.width) asset.width = imported.width;
      if (imported.height) asset.height = imported.height;
      if (imported.kind !== 'image') asset.kind = imported.kind;
      ops.push({ op: 'setAsset', id: assetId, asset });
    }
    if (target.kind === 'node') {
      const targetNode = graph.nodes[target.id];
      const fields: Record<string, unknown> = { asset: assetId };
      if (targetNode?.type === 'file' && !plainText(targetNode.inline).trim()) {
        fields.inline = [{ text: file.name }];
      }
      ops.push({ op: 'setFields', node: target.id, fields });
      await commit(ops);
    } else if (target.kind === 'gallery') {
      const gallery = graph.nodes[target.id];
      const itemType = imported.kind === 'video' || file.type.startsWith('video/') ? 'video' : 'image';
      const itemId = newNodeId(graph, itemType, file.name);
      ops.push({ op: 'insert', node: { id: itemId, type: itemType, asset: assetId }, parent: target.id, index: gallery?.children?.length ?? 0 });
      await commit(ops);
    } else if (target.kind === 'featured') {
      ops.push({ op: 'setDoc', fields: { featured: assetId } });
      await commit(ops);
    } else if (target.kind === 'inlineImage') {
      await commit(ops);
      toolbarHandlers.get(target.blockId)?.({ kind: 'inlineImage', src: imported.src, assetId });
    }
    note(`Imported ${file.name}`);
  } catch (error) {
    state.error = `Could not import ${file.name}: ${(error as Error).message}`;
  }
}

export function setVideoSource(id: string, src: string) {
  const graph = state.graph;
  if (!graph || !src) return;
  const assetId = makeAssetId(graph, src.split(/[?#]/)[0]!.split('/').pop() ?? '', 'video');
  void commit([
    { op: 'setAsset', id: assetId, asset: { src, alt: '', kind: 'video' } },
    { op: 'setFields', node: id, fields: { asset: assetId } },
  ]);
}

export function setAudioSource(id: string, src: string) {
  const graph = state.graph;
  if (!graph || !src.trim()) return;
  const trimmed = src.trim();
  const assetId = makeAssetId(graph, trimmed.split(/[?#]/)[0]!.split('/').pop() ?? '', 'audio');
  void commit([
    { op: 'setAsset', id: assetId, asset: { src: trimmed, alt: '', kind: 'audio' } },
    { op: 'setFields', node: id, fields: { asset: assetId } },
  ]);
}

export function setFileSource(id: string, src: string) {
  const graph = state.graph;
  const node = graph?.nodes[id];
  if (!graph || !node || !src.trim()) return;
  const trimmed = src.trim();
  const filename = trimmed.split(/[?#]/)[0]!.split('/').pop() ?? 'Download';
  const assetId = makeAssetId(graph, filename, 'file');
  const fields: Record<string, unknown> = { asset: assetId };
  if (!plainText(node.inline).trim()) fields.inline = [{ text: decodeURIComponent(filename) }];
  void commit([
    { op: 'setAsset', id: assetId, asset: { src: trimmed, alt: '', kind: 'file' } },
    { op: 'setFields', node: id, fields },
  ]);
}

export function detectEmbedMeta(url: string): { provider?: string; kind?: string } {
  const lower = url.toLowerCase();
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return { provider: 'youtube', kind: 'video' };
  if (lower.includes('vimeo.com')) return { provider: 'vimeo', kind: 'video' };
  if (lower.includes('sketchfab.com')) return { provider: 'sketchfab', kind: 'rich' };
  if (lower.includes('codepen.io')) return { provider: 'codepen', kind: 'rich' };
  return { kind: 'rich' };
}

export function embedPreviewUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes('youtube.com') && parsed.searchParams.get('v')) {
      return `https://www.youtube.com/embed/${parsed.searchParams.get('v')}`;
    }
    if (parsed.hostname === 'youtu.be' && parsed.pathname.slice(1)) {
      return `https://www.youtube.com/embed/${parsed.pathname.slice(1)}`;
    }
    if (parsed.hostname.includes('vimeo.com') && /^\/\d+/.test(parsed.pathname)) {
      return `https://player.vimeo.com/video${parsed.pathname}`;
    }
    if (parsed.hostname.includes('sketchfab.com')) {
      const m = parsed.pathname.match(/([a-f0-9]{32})/i);
      if (m) return `https://sketchfab.com/models/${m[1]}/embed`;
    }
  } catch {
    return null;
  }
  return null;
}

export function setEmbedUrl(id: string, url: string) {
  const trimmed = url.trim();
  if (!trimmed) return;
  const { provider, kind } = detectEmbedMeta(trimmed);
  void setFields(id, { url: trimmed, provider: provider ?? null, kind: kind ?? null });
}

export function addGalleryImage(galleryId: string, src?: string) {
  const graph = state.graph;
  const gallery = graph?.nodes[galleryId];
  if (!graph || !gallery) return;
  const index = gallery.children?.length ?? 0;
  if (src?.trim()) {
    const assetId = makeAssetId(graph, src.split(/[?#]/)[0]!.split('/').pop() ?? '', 'image');
    const imgId = newNodeId(graph, 'image', '');
    void commit([
      { op: 'setAsset', id: assetId, asset: { src: src.trim(), alt: '' } },
      { op: 'insert', node: { id: imgId, type: 'image', asset: assetId }, parent: galleryId, index },
    ]);
    select(imgId);
  } else {
    const imgId = newNodeId(graph, 'image', '');
    void commit([{ op: 'insert', node: { id: imgId, type: 'image' }, parent: galleryId, index }]);
    select(imgId);
  }
}

export function addGalleryVideo(galleryId: string, src?: string) {
  const graph = state.graph;
  const gallery = graph?.nodes[galleryId];
  if (!graph || !gallery) return;
  const index = gallery.children?.length ?? 0;
  if (src?.trim()) {
    const assetId = makeAssetId(graph, src.split(/[?#]/)[0]!.split('/').pop() ?? '', 'video');
    const vidId = newNodeId(graph, 'video', '');
    void commit([
      { op: 'setAsset', id: assetId, asset: { src: src.trim(), alt: '', kind: 'video' } },
      { op: 'insert', node: { id: vidId, type: 'video', asset: assetId }, parent: galleryId, index },
    ]);
    select(vidId);
  } else {
    const vidId = newNodeId(graph, 'video', '');
    void commit([{ op: 'insert', node: { id: vidId, type: 'video' }, parent: galleryId, index }]);
    select(vidId);
  }
}

export function setGalleryLayout(id: string, layout: 'grid' | 'masonry') {
  const node = state.graph?.nodes[id];
  if (!node) return;
  const nextStyle: Record<string, unknown> = { ...((node.style as Record<string, unknown>) ?? {}), layout };
  if (layout === 'masonry' && !nextStyle.columns) nextStyle.columns = 3;
  void commit([{ op: 'setFields', node: id, fields: { style: nextStyle } }]);
}

function tableColumnCount(node: GraphNode): number {
  const head = (node.head as TableRow[] | undefined) ?? [];
  const body = (node.body as TableRow[] | undefined) ?? [];
  const foot = (node.foot as TableRow[] | undefined) ?? [];
  return Math.max(
    head[0]?.cells?.length ?? 0,
    body[0]?.cells?.length ?? 0,
    foot[0]?.cells?.length ?? 0,
    1,
  );
}

export function updateTableCell(
  id: string,
  section: 'head' | 'body' | 'foot',
  rowIdx: number,
  colIdx: number,
  inline: Span[],
) {
  const node = state.graph?.nodes[id];
  if (!node || node.type !== 'table') return;
  const rows = ((node[section] as TableRow[] | undefined) ?? []).map((r, rI) =>
    rI === rowIdx
      ? { ...r, cells: r.cells.map((c, cI) => (cI === colIdx ? { ...c, inline } : c)) }
      : r,
  );
  void setFields(id, { [section]: rows });
}

export function addTableRow(id: string, section: 'body' | 'head' | 'foot' = 'body') {
  const node = state.graph?.nodes[id];
  if (!node || node.type !== 'table') return;
  const cols = tableColumnCount(node);
  const tag: 'th' | 'td' = section === 'head' ? 'th' : 'td';
  const existing = (node[section] as TableRow[] | undefined) ?? [];
  const freshRow: TableRow = {
    cells: Array.from({ length: cols }, (_, i) => ({
      inline: section === 'head' ? [{ text: `Column ${i + 1}` }] : [],
      ...(tag === 'th' ? { tag: 'th' } : {}),
    })),
  };
  void setFields(id, { [section]: [...existing, freshRow] });
}

export function removeTableRow(id: string, section: 'head' | 'body' | 'foot', rowIdx: number) {
  const node = state.graph?.nodes[id];
  if (!node || node.type !== 'table') return;
  const existing = (node[section] as TableRow[] | undefined) ?? [];
  if (section === 'body' && existing.length <= 1) return;
  const next = existing.filter((_, i) => i !== rowIdx);
  void setFields(id, { [section]: next.length ? next : null });
}

export function addTableColumn(id: string) {
  const node = state.graph?.nodes[id];
  if (!node || node.type !== 'table') return;
  const cols = tableColumnCount(node);
  const patch: Record<string, TableRow[]> = {};
  for (const sec of ['head', 'body', 'foot'] as const) {
    const rows = node[sec] as TableRow[] | undefined;
    if (!rows?.length) continue;
    patch[sec] = rows.map((row) => ({
      ...row,
      cells: [
        ...row.cells,
        {
          inline: sec === 'head' ? [{ text: `Column ${cols + 1}` }] : [],
          ...(sec === 'head' ? { tag: 'th' } : {}),
        },
      ],
    }));
  }
  void setFields(id, patch);
}

export function removeTableColumn(id: string, colIdx: number) {
  const node = state.graph?.nodes[id];
  if (!node || node.type !== 'table') return;
  if (tableColumnCount(node) <= 1) return;
  const patch: Record<string, TableRow[]> = {};
  for (const sec of ['head', 'body', 'foot'] as const) {
    const rows = node[sec] as TableRow[] | undefined;
    if (!rows?.length) continue;
    patch[sec] = rows.map((row) => ({
      ...row,
      cells: row.cells.filter((_, i) => i !== colIdx),
    }));
  }
  void setFields(id, patch);
}

export function toggleTableSection(id: string, section: 'head' | 'foot') {
  const node = state.graph?.nodes[id];
  if (!node || node.type !== 'table') return;
  const existing = node[section] as TableRow[] | undefined;
  if (existing?.length) {
    void setFields(id, { [section]: null });
  } else {
    addTableRow(id, section);
  }
}

export function addAccordionItem(accordionId: string) {
  const graph = state.graph;
  const acc = graph?.nodes[accordionId];
  if (!graph || !acc || acc.type !== 'accordion') return;
  const index = acc.children?.length ?? 0;
  const taken = new Set<string>();
  const itemId = newNodeId(graph, 'accordionItem', `item-${index + 1}`, taken);
  const pId = newNodeId(graph, 'paragraph', '', taken);
  void commit([
    {
      op: 'insert',
      node: { id: itemId, type: 'accordionItem', inline: [{ text: `Accordion item ${index + 1}` }], children: [] },
      parent: accordionId,
      index,
    },
    { op: 'insert', node: { id: pId, type: 'paragraph', inline: [] }, parent: itemId, index: 0 },
  ]);
  focusBlock({ id: pId, pos: 'start' });
}

export function removeAccordionItem(accordionId: string, itemId: string) {
  const graph = state.graph;
  const acc = graph?.nodes[accordionId];
  if (!graph || !acc) return;
  const siblings = acc.children ?? [];
  const idx = siblings.indexOf(itemId);
  const nextSelected = siblings[idx + 1] ?? siblings[idx - 1] ?? accordionId;
  void commit([{ op: 'delete', node: itemId }]);
  select(nextSelected);
}

export function removeGalleryItem(galleryId: string, childId: string) {
  const graph = state.graph;
  const gallery = graph?.nodes[galleryId];
  if (!graph || !gallery) return;
  const siblings = gallery.children ?? [];
  const idx = siblings.indexOf(childId);
  const nextSelected = siblings[idx + 1] ?? siblings[idx - 1] ?? galleryId;
  void commit([{ op: 'delete', node: childId }]);
  select(nextSelected);
}

export function addChildParagraph(parentId: string) {
  const graph = state.graph;
  const parent = graph?.nodes[parentId];
  if (!graph || !parent) return;
  const fresh: GraphNode = { id: newNodeId(graph, 'paragraph', ''), type: 'paragraph', inline: [] };
  void commit([{ op: 'insert', node: fresh, parent: parentId, index: parent.children?.length ?? 0 }]);
  focusBlock({ id: fresh.id, pos: 'start' });
}

export interface FootnoteItem {
  id: string;
  inline: Span[];
}

export function ensureFootnoteAndInsert(insertRef: (noteId: string, label: string) => void) {
  const graph = state.graph;
  if (!graph) return;
  const existing = Object.values(graph.nodes).find((n) => n.type === 'footnotes');
  const legacyList = (existing?.notes as FootnoteItem[] | undefined) ?? [];
  const usesRichChildren = !existing || !legacyList.length;

  if (usesRichChildren) {
    const taken = new Set<string>();
    const fnId = newNodeId(graph, 'footnote', 'fn', taken);
    const pId = newNodeId(graph, 'paragraph', '', taken);
    const label = String((existing?.children?.length ?? 0) + 1);
    const footnotesId = existing?.id ?? newNodeId(graph, 'footnotes', '', taken);

    // Insert footnoteRef into ProseMirror first so commit bundles pendingText + the new footnote atomically.
    insertRef(fnId, label);

    const ops: Op[] = existing
      ? [
          { op: 'insert', node: { id: fnId, type: 'footnote', children: [] }, parent: footnotesId, index: existing.children?.length ?? 0 },
          { op: 'insert', node: { id: pId, type: 'paragraph', inline: [] }, parent: fnId, index: 0 },
        ]
      : [
          { op: 'insert', node: { id: footnotesId, type: 'footnotes', children: [] }, parent: null, index: graph.doc.children.length },
          { op: 'insert', node: { id: fnId, type: 'footnote', children: [] }, parent: footnotesId, index: 0 },
          { op: 'insert', node: { id: pId, type: 'paragraph', inline: [] }, parent: fnId, index: 0 },
        ];
    void commit(withReorderedFootnotes(ops));
    state.editingFootnote = { footnotesId, noteId: fnId };
    focusBlock({ id: pId, pos: 'start' });
    return;
  }

  const notes = [...legacyList];
  const noteId = `fn-${Math.random().toString(36).slice(2, 8)}`;
  const label = String(notes.length + 1);
  notes.push({ id: noteId, inline: [] });
  insertRef(noteId, label);
  void commit(withReorderedFootnotes([{ op: 'setFields', node: existing.id, fields: { notes } }]));
  state.editingFootnote = { footnotesId: existing.id, noteId };
}

export function addFootnote(footnotesId: string) {
  const node = state.graph?.nodes[footnotesId];
  if (!node) return;
  const notes = [...((node.notes as FootnoteItem[] | undefined) ?? [])];
  notes.push({ id: `fn-${Math.random().toString(36).slice(2, 8)}`, inline: [] });
  void setFields(footnotesId, { notes });
}

export function updateFootnote(footnotesId: string, noteId: string, inline: Span[]) {
  const node = state.graph?.nodes[footnotesId];
  if (!node) return;
  const notes = ((node.notes as FootnoteItem[] | undefined) ?? []).map((n) => (n.id === noteId ? { ...n, inline } : n));
  void setFields(footnotesId, { notes });
}

export function openFootnoteModal(footnotesId: string, noteId: string) {
  state.editingFootnote = { footnotesId, noteId };
  select(footnotesId);
}

export function closeFootnoteModal() {
  state.editingFootnote = null;
}

// Converts legacy inline `notes[]` items on a footnotes block into real `footnote` child containers while preserving note IDs and order.
export function promoteFootnotesToRich(footnotesId: string, openNoteId?: string) {
  const graph = state.graph;
  const node = graph?.nodes[footnotesId];
  if (!graph || !node) return;
  const legacy = (node.notes as FootnoteItem[] | undefined) ?? [];
  if (!legacy.length) return;
  const baseIndex = node.children?.length ?? 0;
  const ops: Op[] = [{ op: 'setFields', node: footnotesId, fields: { notes: null } }];
  const taken = new Set<string>();
  legacy.forEach((item, offset) => {
    const fnId = item.id;
    const pId = newNodeId(graph, 'paragraph', plainText(item.inline), taken);
    ops.push({ op: 'insert', node: { id: fnId, type: 'footnote', children: [] }, parent: footnotesId, index: baseIndex + offset });
    ops.push({ op: 'insert', node: { id: pId, type: 'paragraph', inline: item.inline ?? [] }, parent: fnId, index: 0 });
  });
  void commit(ops);
  if (openNoteId) state.editingFootnote = { footnotesId, noteId: openNoteId };
}

export function addRichFootnote(footnotesId: string, openModal = true) {
  const graph = state.graph;
  const node = graph?.nodes[footnotesId];
  if (!graph || !node) return;
  const legacy = (node.notes as FootnoteItem[] | undefined) ?? [];
  if (legacy.length) promoteFootnotesToRich(footnotesId);
  const live = state.graph;
  const liveNode = live?.nodes[footnotesId];
  if (!live || !liveNode) return;
  const taken = new Set<string>();
  const fnId = newNodeId(live, 'footnote', 'fn', taken);
  const pId = newNodeId(live, 'paragraph', '', taken);
  const index = liveNode.children?.length ?? 0;
  void commit([
    { op: 'insert', node: { id: fnId, type: 'footnote', children: [] }, parent: footnotesId, index },
    { op: 'insert', node: { id: pId, type: 'paragraph', inline: [] }, parent: fnId, index: 0 },
  ]);
  if (openModal) state.editingFootnote = { footnotesId, noteId: fnId };
  focusBlock({ id: pId, pos: 'start' });
}

export function addBlockToContainer(containerId: string, kind: 'paragraph' | 'heading' | 'image' | 'code' | 'list' | 'quote') {
  const graph = state.graph;
  const container = graph?.nodes[containerId];
  if (!graph || !container) return;
  const index = container.children?.length ?? 0;
  const taken = new Set<string>();
  if (kind === 'list') {
    const listId = newNodeId(graph, 'list', '', taken);
    const itemId = newNodeId(graph, 'listItem', '', taken);
    void commit([
      { op: 'insert', node: { id: listId, type: 'list', ordered: false, children: [] }, parent: containerId, index },
      { op: 'insert', node: { id: itemId, type: 'listItem', inline: [] }, parent: listId, index: 0 },
    ]);
    focusBlock({ id: itemId, pos: 'start' });
    return;
  }
  if (kind === 'quote') {
    const quoteId = newNodeId(graph, 'quote', '', taken);
    const paraId = newNodeId(graph, 'paragraph', '', taken);
    void commit([
      { op: 'insert', node: { id: quoteId, type: 'quote', citation: [], children: [] }, parent: containerId, index },
      { op: 'insert', node: { id: paraId, type: 'paragraph', inline: [] }, parent: quoteId, index: 0 },
    ]);
    focusBlock({ id: paraId, pos: 'start' });
    return;
  }
  const id = newNodeId(graph, kind, '', taken);
  const fresh: GraphNode =
    kind === 'image'
      ? { id, type: 'image' }
      : kind === 'code'
        ? { id, type: 'code', text: '' }
        : kind === 'heading'
          ? { id, type: 'heading', level: 2, inline: [] }
          : { id, type: 'paragraph', inline: [] };
  void commit([{ op: 'insert', node: fresh, parent: containerId, index }]);
  focusBlock({ id, pos: 'start' });
}

export function removeFootnote(footnotesId: string, noteId: string) {
  const graph = state.graph;
  const node = graph?.nodes[footnotesId];
  if (!graph || !node) return;
  const live = withPendingText(graph);
  const ops: Op[] = [];
  // Strip any footnoteRef spans pointing at the removed note so validation stays clean.
  for (const n of Object.values(live.nodes)) {
    for (const field of ['inline', 'caption', 'citation'] as const) {
      const spans = n[field] as Span[] | undefined;
      if (!Array.isArray(spans) || !spans.some((s) => s.type === 'footnoteRef' && s.note === noteId)) continue;
      const cleaned = spans.filter((s) => !(s.type === 'footnoteRef' && s.note === noteId));
      if (field === 'inline') {
        pendingText.delete(n.id);
        ops.push({ op: 'setInline', node: n.id, inline: cleaned });
      } else {
        ops.push({ op: 'setFields', node: n.id, fields: { [field]: cleaned.length ? cleaned : null } });
      }
    }
    if (n.type === 'table') {
      const patch: Record<string, TableRow[]> = {};
      for (const sec of ['head', 'body', 'foot'] as const) {
        const rows = n[sec] as TableRow[] | undefined;
        if (!Array.isArray(rows)) continue;
        let changed = false;
        const nextRows = rows.map((row) => ({
          ...row,
          cells: row.cells.map((cell) => {
            if (!cell.inline.some((s) => s.type === 'footnoteRef' && s.note === noteId)) return cell;
            changed = true;
            return { ...cell, inline: cell.inline.filter((s) => !(s.type === 'footnoteRef' && s.note === noteId)) };
          }),
        }));
        if (changed) patch[sec] = nextRows;
      }
      if (Object.keys(patch).length) ops.push({ op: 'setFields', node: n.id, fields: patch });
    }
  }
  if (live.nodes[noteId]?.type === 'footnote') {
    dropPendingInside(live, [noteId]);
    ops.push({ op: 'delete', node: noteId });
  } else {
    const notes = ((node.notes as FootnoteItem[] | undefined) ?? []).filter((n) => n.id !== noteId);
    ops.push({ op: 'setFields', node: footnotesId, fields: { notes } });
  }
  if (state.editingFootnote?.noteId === noteId) state.editingFootnote = null;
  void commit(withReorderedFootnotes(ops));
}

export function selectAllTextInBlock(id: string) {
  const view = getEditorView(id);
  if (!view) return;
  const prefixLen = typoraKey.getState(view.state)?.headingPrefixLen ?? 0;
  const from = Math.min(prefixLen, view.state.doc.content.size);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, view.state.doc.content.size)));
  view.focus();
}

export function exitTextToBlock(id: string) {
  const view = getEditorView(id);
  if (view) view.dom.blur();
  select(id);
}

export async function copyCurrentToClipboard() {
  const graph = state.graph;
  if (!graph) return;
  const live = withPendingText(graph);
  if (state.textSelectionScope) {
    const text = plainText(currentSpans(state.textSelectionScope.id));
    await navigator.clipboard?.writeText(text);
    note('Copied block text');
    return;
  }
  if (state.textRange) {
    const fragment = crossBlockFragmentOf(live, state.textRange);
    if (fragment) {
      await navigator.clipboard?.writeText(toMarkdown(fragment));
      note('Copied text across blocks');
    }
    return;
  }
  const blocks = selectedBlocks();
  if (!blocks.length) return;
  const fragment = fragmentOf(live, blocks);
  await navigator.clipboard?.writeText(toMarkdown(fragment));
  note(`Copied ${blocks.length === 1 ? 'a block' : `${blocks.length} blocks`}`);
}

export function setDocFields(fields: Record<string, unknown>) {
  if (!state.graph) return;
  void commit([{ op: 'setDoc', fields }]);
  const listed = state.docs.find((doc) => doc.path === state.path);
  if (listed) {
    if (typeof fields.title === 'string') listed.title = fields.title;
    if (typeof fields.kind === 'string') listed.kind = fields.kind;
    if (typeof fields.excerpt === 'string') listed.excerpt = fields.excerpt;
    if (typeof fields.date === 'string') listed.date = fields.date;
  }
}

export function renameCurrentSlug(slug: string) {
  if (!state.path || !slug.trim()) return;
  renameDocument(state.path, slug.trim());
}

export async function duplicateDoc(path: string) {
  if (!state.dir) return;
  const api = await backend;
  try {
    const { path: copyPath } = await api.duplicate(path);
    state.docs = await api.list(state.dir);
    await openDocument(copyPath);
    note('Duplicated document');
  } catch (error) {
    state.error = `Could not duplicate: ${(error as Error).message}`;
  }
}

export async function deleteDoc(path: string) {
  if (!state.dir) return;
  const api = await backend;
  try {
    await api.remove(path);
    state.docs = await api.list(state.dir);
    if (state.path === path) {
      stopWatching?.();
      stopWatching = null;
      state.path = '';
      state.graph = null;
      state.revision = '';
      state.selected = null;
      state.range = [];
      state.textRange = null;
      const next = state.docs.find((doc) => doc.kind !== 'settings')?.path;
      if (next) await openDocument(next);
      else await newDocument('post');
    }
    note('Deleted document');
  } catch (error) {
    state.error = `Could not delete: ${(error as Error).message}`;
  }
}

export function registerInlineImageAsset(src: string): string | null {
  const graph = state.graph;
  if (!graph || !src.trim()) return null;
  const assetId = makeAssetId(graph, src.split(/[?#]/)[0]!.split('/').pop() ?? '', 'inline');
  void commit([{ op: 'setAsset', id: assetId, asset: { src: src.trim(), alt: '' } }]);
  return assetId;
}

// Development builds expose the live editor state for debugging in the browser console.
if (import.meta.env.DEV) Object.assign(window, { tailless: { state, undoStack, redoStack, pendingText } });
