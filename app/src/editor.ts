// Editor state and actions. Every change becomes store operations sent through the backend; nothing here writes files.
import { reactive } from 'vue';
import { backend, ConflictError, type DocumentSummary } from './backend';
import { newNodeId, plainText, siblingsOf, TEXT_TYPES, type Graph, type GraphNode, type Op, type Span } from './graph';
import { clearHistory, record, redoStack, undoStack, type HistoryEntry } from './history';

export type FocusTarget = { id: string; pos: 'start' | 'end' | number };

export const state = reactive({
  dir: '',
  docs: [] as DocumentSummary[],
  path: '',
  graph: null as Graph | null,
  revision: '',
  selected: null as string | null,
  focus: null as FocusTarget | null,
  saving: false,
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
let statusTimer: number | undefined;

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

export async function openFolder(dir: string) {
  const api = await backend;
  state.error = '';
  try {
    state.docs = await api.list(dir);
    state.dir = dir;
    remember('tailless.dir', dir);
  } catch (error) {
    state.error = `Could not list ${dir}: ${(error as Error).message}`;
  }
}

export async function pickFolder() {
  const dir = await (await backend).pickFolder();
  if (dir) await openFolder(dir);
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
    state.revision = loaded.revision;
    state.selected = null;
    externalRevision = '';
    remember('tailless.path', path);
    stopWatching = await api.watch(path, (revision) => {
      externalRevision = revision;
      if (!inFlight && revision !== state.revision) void reloadFromDisk('Updated from disk');
    });
  } catch (error) {
    state.error = `Could not open ${path}: ${(error as Error).message}`;
  }
}

export async function restoreSession() {
  const dir = recall('tailless.dir') || (import.meta.env.VITE_TAILLESS_CONTENT_DIR as string | undefined) || '';
  if (dir) await openFolder(dir);
  const path = recall('tailless.path');
  if (path && state.docs.some((doc) => doc.path === path)) await openDocument(path);
}

async function reloadFromDisk(message: string) {
  if (!state.path) return;
  const loaded = await (await backend).read(state.path);
  state.graph = loaded.graph;
  state.revision = loaded.revision;
  if (state.selected && !loaded.graph.nodes[state.selected]) state.selected = null;
  note(message);
}

// Sends operations in order, one batch at a time. On a conflict the batch is retried once against the latest file, so an agent's edit elsewhere in the document does not discard local typing. Resolves to whether the batch was saved.
type SendMode = { kind: 'edit'; textNode?: string } | { kind: 'history' };

function send(ops: Op[], mode: SendMode = { kind: 'edit' }): Promise<boolean> {
  if (!ops.length || !state.path) return queue.then(() => false);
  inFlight++;
  state.saving = true;
  const result = queue.then(async () => {
    const api = await backend;
    try {
      let before = state.graph;
      let loaded;
      try {
        loaded = await api.apply(state.path, state.revision, ops);
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
        const fresh = await api.read(state.path);
        before = fresh.graph;
        loaded = await api.apply(state.path, fresh.revision, ops);
        note('Merged with a change made elsewhere');
      }
      if (mode.kind === 'edit' && before) record(before, loaded.graph, mode.textNode);
      state.graph = loaded.graph;
      state.revision = loaded.revision;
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

export const undo = () => step(undoStack, redoStack, (entry) => entry.undo, 'Undone');
export const redo = () => step(redoStack, undoStack, (entry) => entry.redo, 'Redone');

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
}

export function focusBlock(target: FocusTarget) {
  state.focus = target;
  state.selected = target.id;
}

// Enter: the text after the cursor becomes a new block after this one.
export async function splitBlock(id: string, before: Span[], after: Span[]) {
  const graph = state.graph;
  const node = graph?.nodes[id];
  if (!graph || !node) return;
  const type = node.type === 'heading' ? 'paragraph' : node.type;
  const fresh: GraphNode = { id: newNodeId(graph, type, plainText(after)), type, inline: after };
  const { parent, list } = siblingsOf(graph, id);
  pendingText.set(id, before);
  await commit([{ op: 'insert', node: fresh, parent, index: list.indexOf(id) + 1 }]);
  if (state.graph?.nodes[fresh.id]) focusBlock({ id: fresh.id, pos: 'start' });
}

// Backspace at the start: join this block's text onto the previous text block and remove this one.
export async function mergeWithPrevious(id: string, spans: Span[]): Promise<boolean> {
  const graph = state.graph;
  if (!graph) return false;
  const { list } = siblingsOf(graph, id);
  const previous = graph.nodes[list[list.indexOf(id) - 1] ?? ''];
  if (!previous || !TEXT_TYPES.has(previous.type) || graph.nodes[id]?.children?.length) return false;
  const head = currentSpans(previous.id);
  const joinAt = head.reduce((size, span) => size + ('text' in span ? span.text.length : 1), 0);
  pendingText.delete(id);
  await commit([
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
    if (TEXT_TYPES.has(node.type)) out.push(id);
    node.children?.forEach(visit);
  };
  graph.doc.children.forEach(visit);
  return out;
}

export function moveBy(id: string, delta: -1 | 1) {
  const graph = state.graph;
  if (!graph) return;
  const { parent, list } = siblingsOf(graph, id);
  const index = list.indexOf(id) + delta;
  if (index < 0 || index >= list.length) return;
  return commit([{ op: 'move', node: id, parent, index }]);
}

// Drag and drop: place `id` before or after `target`, in the target's parent.
export function moveNextTo(id: string, target: string, after: boolean) {
  const graph = state.graph;
  if (!graph || id === target || isInside(graph, target, id)) return;
  const { parent, list } = siblingsOf(graph, target);
  const without = list.filter((sibling) => sibling !== id);
  return commit([{ op: 'move', node: id, parent, index: without.indexOf(target) + (after ? 1 : 0) }]);
}

function isInside(graph: Graph, id: string, ancestor: string): boolean {
  for (let node = graph.nodes[id]; node?.parent; node = graph.nodes[node.parent]) {
    if (node.parent === ancestor) return true;
  }
  return false;
}

export async function deleteBlock(id: string) {
  const graph = state.graph;
  if (!graph) return;
  const order = textBlocksInOrder();
  const neighbour = order[order.indexOf(id) - 1] ?? order[order.indexOf(id) + 1];
  pendingText.delete(id);
  await commit([{ op: 'delete', node: id }]);
  state.selected = neighbour && state.graph?.nodes[neighbour] ? neighbour : null;
}

export async function insertParagraphAfter(id: string) {
  const graph = state.graph;
  if (!graph) return;
  const { parent, list } = siblingsOf(graph, id);
  const fresh: GraphNode = { id: newNodeId(graph, 'paragraph', ''), type: 'paragraph', inline: [] };
  await commit([{ op: 'insert', node: fresh, parent, index: list.indexOf(id) + 1 }]);
  focusBlock({ id: fresh.id, pos: 'start' });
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
