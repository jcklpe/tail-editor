// Typora-style live Markdown editing on top of ProseMirror spans and heading blocks.
// Active Markdown markers (`# `, `**`, `*`, `` ` ``, `~~`, `==`, `[](url)`) use the transient `mdSyntax`
// mark inside the editor view and are never serialized into `content-graph/0.1` spans.
import type { Mark, Node as PMNode } from 'prosemirror-model';
import { EditorState, Plugin, PluginKey, Selection, TextSelection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { schema } from './spans';

export const typoraKey = new PluginKey<TyporaPluginState>('typora');

export interface ExpandedRange {
  openFrom: number;
  contentFrom: number;
  contentTo: number;
  closeTo: number;
  marks: string[];
  href?: string;
}

export interface TyporaPluginState {
  focused: boolean;
  suppressedPos: number | null;
  lastCursorPos: number | null;
  headingPrefixLen: number;
  expanded: ExpandedRange | null;
}

export interface InlineMatch {
  from: number;
  to: number;
  text: string;
  suffix?: string;
  mark: 'strong' | 'em' | 's' | 'highlight' | 'code' | 'link';
  href?: string;
}

export interface TyporaOptions {
  headingLevel?: () => number | null;
  onHeadingLevel?: (level: number, cursorOffset: number) => void;
  onHeadingToParagraph?: (cursorOffset: number) => void;
}

const EXPANDABLE_MARKS = ['link', 'strong', 'em', 's', 'highlight', 'code'] as const;
const MARK_DELIMS: { mark: string; open: string; close: string }[] = [
  { mark: 'strong', open: '**', close: '**' },
  { mark: 'em', open: '*', close: '*' },
  { mark: 's', open: '~~', close: '~~' },
  { mark: 'highlight', open: '==', close: '==' },
  { mark: 'code', open: '`', close: '`' },
];

export function buildDelimiters(marks: string[], href?: string): { open: string; close: string } {
  let open = '';
  let close = '';
  if (href !== undefined) {
    open += '[';
  }
  for (const rule of MARK_DELIMS) {
    if (marks.includes(rule.mark)) {
      open += rule.open;
    }
  }
  for (let i = MARK_DELIMS.length - 1; i >= 0; i--) {
    const rule = MARK_DELIMS[i]!;
    if (marks.includes(rule.mark)) {
      close += rule.close;
    }
  }
  if (href !== undefined) {
    close += `](${href})`;
  }
  return { open, close };
}

export function parseDelimiterPair(openText: string, closeText: string): { marks: string[]; href?: string } | null {
  let restOpen = openText;
  let restClose = closeText;
  let href: string | undefined;

  if (restOpen.startsWith('[')) {
    const linkMatch = /\]\(([^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)$/.exec(restClose);
    if (!linkMatch || !linkMatch[1]!.trim()) return null;
    href = linkMatch[1]!;
    restOpen = restOpen.slice(1);
    restClose = restClose.slice(0, restClose.length - linkMatch[0].length);
  } else if (/\]\(.*\)$/.test(restClose)) {
    return null;
  }

  const marks: string[] = [];
  while (restOpen.length > 0 || restClose.length > 0) {
    let matched = false;
    for (const rule of MARK_DELIMS) {
      if (restOpen.startsWith(rule.open) && restClose.endsWith(rule.close)) {
        marks.push(rule.mark);
        restOpen = restOpen.slice(rule.open.length);
        restClose = restClose.slice(0, restClose.length - rule.close.length);
        matched = true;
        break;
      }
    }
    if (!matched) return null;
  }

  return marks.length || href !== undefined ? { marks, href } : null;
}

// Finds a newly closed Markdown inline token ending right at the end of `text`.
export function findCompletedInlineMatch(text: string): InlineMatch | null {
  if (!text) return null;
  const end = text.length;
  const last = text[end - 1]!;

  if (last === ')' || /[\s.,;:!?]/.test(last)) {
    const m = /\[([^[\]\n]+)\]\(([^()\s]+(?:\([^()\n]*\)[^()\s]*)*)\)([\s.,;:!?]?)$/.exec(text);
    if (m && m[1] && m[2] && (last === ')' || m[3])) {
      return { from: end - m[0].length, to: end, text: m[1], suffix: m[3] || undefined, mark: 'link', href: m[2] };
    }
  }

  if (last === '`') {
    if (text.endsWith('```') || text === '``') return null;
    const m = /(?:^|([^`]))`([^`\n]+)`$/.exec(text);
    if (m && m[2]) {
      const start = end - m[0].length + (m[1]?.length ?? 0);
      return { from: start, to: end, text: m[2], mark: 'code' };
    }
  }

  if (last === '~' && text.endsWith('~~')) {
    const m = /~~([^\s~](?:[^~\n]*?[^\s~])?)~~$/.exec(text);
    if (m && m[1]) {
      return { from: end - m[0].length, to: end, text: m[1], mark: 's' };
    }
  }

  if (last === '=' && text.endsWith('==')) {
    const m = /==([^\s=](?:[^=\n]*?[^\s=])?)==$/.exec(text);
    if (m && m[1]) {
      return { from: end - m[0].length, to: end, text: m[1], mark: 'highlight' };
    }
  }

  if (last === '*') {
    if (text.endsWith('**')) {
      const m = /(?:^|([^*]))\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*$/.exec(text);
      if (m && m[2]) {
        const start = end - m[0].length + (m[1]?.length ?? 0);
        return { from: start, to: end, text: m[2], mark: 'strong' };
      }
      return null;
    }
    const m = /(?:^|([^*]))\*([^\s*](?:[^*\n]*?[^\s*])?)\*$/.exec(text);
    if (m && m[2]) {
      const start = end - m[0].length + (m[1]?.length ?? 0);
      return { from: start, to: end, text: m[2], mark: 'em' };
    }
  }

  if (last === '_') {
    if (text.endsWith('__')) {
      const m = /(?:^|([^\w_]))__([^\s_](?:[^_\n]*?[^\s_])?)__$/.exec(text);
      if (m && m[2]) {
        const start = end - m[0].length + (m[1]?.length ?? 0);
        return { from: start, to: end, text: m[2], mark: 'strong' };
      }
      return null;
    }
    const m = /(?:^|([^\w_]))_([^\s_](?:[^_\n]*?[^\s_])?)_$/.exec(text);
    if (m && m[2]) {
      const start = end - m[0].length + (m[1]?.length ?? 0);
      return { from: start, to: end, text: m[2], mark: 'em' };
    }
  }

  return null;
}

function typoraMarkSignature(marks: readonly Mark[]): { marks: string[]; href?: string; key: string } | null {
  const names: string[] = [];
  let href: string | undefined;
  for (const name of EXPANDABLE_MARKS) {
    const type = schema.marks[name]!;
    const found = type.isInSet(marks);
    if (!found) continue;
    if (name === 'link') href = String(found.attrs.href ?? '');
    else names.push(name);
  }
  if (!names.length && href === undefined) return null;
  return { marks: names, href, key: `${names.join(',')}|${href ?? ''}` };
}

function findRunAt(
  doc: PMNode,
  pos: number,
  minPos: number,
): { from: number; to: number; marks: string[]; href?: string } | null {
  const runs: { from: number; to: number; marks: string[]; href?: string; key: string }[] = [];
  const mdSyntax = schema.marks.mdSyntax!;
  doc.forEach((child, offset) => {
    const start = offset;
    const end = offset + child.nodeSize;
    if (!child.isText || end <= minPos || mdSyntax.isInSet(child.marks)) return;
    const clampedStart = Math.max(start, minPos);
    const sig = typoraMarkSignature(child.marks);
    if (!sig) return;
    const prev = runs.at(-1);
    if (prev && prev.to === clampedStart && prev.key === sig.key) {
      prev.to = end;
    } else {
      runs.push({ from: clampedStart, to: end, ...sig });
    }
  });
  // Prefer strict containment first so touching adjacent formatted runs pick the one strictly entered.
  const strict = runs.find((run) => run.from < pos && pos < run.to);
  if (strict) return { from: strict.from, to: strict.to, marks: strict.marks, href: strict.href };
  const touching = runs.find((run) => run.from <= pos && pos <= run.to);
  return touching ? { from: touching.from, to: touching.to, marks: touching.marks, href: touching.href } : null;
}

interface MarkedSyntaxPieces {
  heading: { from: number; to: number; text: string } | null;
  open: { from: number; to: number; text: string } | null;
  close: { from: number; to: number; text: string } | null;
}

function scanSyntaxPieces(doc: PMNode): MarkedSyntaxPieces {
  const mdSyntax = schema.marks.mdSyntax!;
  let heading: { from: number; to: number; text: string } | null = null;
  let openFrom: number | null = null;
  let openTo: number | null = null;
  let closeFrom: number | null = null;
  let closeTo: number | null = null;

  doc.forEach((child, offset) => {
    const mark = child.isText ? mdSyntax.isInSet(child.marks) : null;
    if (!mark) return;
    const end = offset + child.nodeSize;
    const role = mark.attrs.role;
    if (role === 'heading') {
      heading = heading && heading.to === offset ? { from: heading.from, to: end, text: heading.text + (child.text ?? '') } : { from: offset, to: end, text: child.text ?? '' };
    } else if (role === 'open') {
      if (openFrom === null) openFrom = offset;
      openTo = end;
    } else if (role === 'close') {
      if (closeFrom === null) closeFrom = offset;
      closeTo = end;
    }
  });

  const open = openFrom !== null && openTo !== null ? { from: openFrom, to: openTo, text: doc.textBetween(openFrom, openTo, '', '\ufffc') } : null;
  const close = closeFrom !== null && closeTo !== null ? { from: closeFrom, to: closeTo, text: doc.textBetween(closeFrom, closeTo, '', '\ufffc') } : null;
  return { heading, open, close };
}

function setPos(tr: Transaction, pos: number) {
  const clamped = Math.max(0, Math.min(pos, tr.doc.content.size));
  tr.setSelection(TextSelection.create(tr.doc, clamped));
}

function collapseExpandedInTr(tr: Transaction, pieces: MarkedSyntaxPieces): number {
  let delta = 0;
  if (pieces.close) {
    tr.delete(pieces.close.from, pieces.close.to);
    delta -= pieces.close.to - pieces.close.from;
  }
  if (pieces.open) {
    tr.delete(pieces.open.from, pieces.open.to);
    delta -= pieces.open.to - pieces.open.from;
  }
  return delta;
}

// Reconciles the heading prefix (`## `) inside a focused heading node; triggers level change or paragraph unwrap when `#` chars change.
function reconcileHeadingPrefix(
  state: EditorState,
  tr: Transaction,
  level: number | null,
  pieces: MarkedSyntaxPieces,
  headingPrefixLen: number,
  options: TyporaOptions,
): { headingPrefixLen: number; converted?: boolean } {
  if (!level) return { headingPrefixLen: 0 };
  const mdHeading = schema.marks.mdSyntax!.create({ role: 'heading', group: 'heading' });
  const curPrefixLen = pieces.heading ? pieces.heading.to : headingPrefixLen;

  // Ensure focused heading has its prefix when just focused.
  if (!pieces.heading && curPrefixLen === 0) {
    const prefix = `${'#'.repeat(level)} `;
    tr.insert(0, schema.text(prefix, [mdHeading]));
    const mapped = tr.selection.from + prefix.length;
    setPos(tr, mapped);
    return { headingPrefixLen: prefix.length };
  }

  // Inspect current prefix up to a small bound so typing `#` or deleting `#` / `' '` adjusts smoothly.
  const probe = tr.doc.textBetween(0, Math.min(tr.doc.content.size, 10), '', '\ufffc');
  const match = /^(#{1,6}) /.exec(probe);
  if (match) {
    const newLevel = match[1]!.length;
    const newLen = newLevel + 1;
    if (!pieces.heading || pieces.heading.from !== 0 || pieces.heading.to !== newLen) {
      if (pieces.heading) tr.removeMark(0, pieces.heading.to, schema.marks.mdSyntax!);
      tr.addMark(0, newLen, mdHeading);
    }
    if (newLevel !== level) {
      const canonicalCursor = tr.selection.from - newLen;
      queueMicrotask(() => options.onHeadingLevel?.(newLevel, canonicalCursor));
      return { headingPrefixLen: newLen, converted: true };
    }
    return { headingPrefixLen: newLen };
  }

  // User deleted `#` or `' '` from heading prefix -> unwrap heading back to paragraph.
  if (pieces.heading) {
    tr.removeMark(pieces.heading.from, pieces.heading.to, schema.marks.mdSyntax!);
    // If all `#`s were deleted leaving only a single orphan space `' '`, strip that separator space too.
    if (/^ [^#\s]?/.test(probe) && !probe.startsWith('  ')) {
      tr.delete(0, 1);
    }
  }
  const canonicalCursor = Math.max(0, tr.selection.from);
  queueMicrotask(() => options.onHeadingToParagraph?.(canonicalCursor));
  return { headingPrefixLen: 0, converted: true };
}

function isUserInsertion(transactions: readonly Transaction[]): boolean {
  return transactions.some(
    (tr) =>
      tr.docChanged &&
      !tr.getMeta('typoraInternal') &&
      tr.steps.some((step) => {
        const json = step.toJSON() as { stepType?: string; slice?: { content?: unknown[] } };
        return json.stepType === 'replace' && Boolean(json.slice?.content?.length);
      }),
  );
}

function tryInlineInputRule(tr: Transaction, isInsert: boolean, minPos: number): number | null {
  if (!isInsert || !tr.selection.empty) return null;
  const cursor = tr.selection.from;
  if (cursor <= minPos) return null;

  // Scan back inside the current unmarked plain text run containing `cursor`.
  const mdSyntax = schema.marks.mdSyntax!;
  let segStart = cursor;
  let valid = true;
  tr.doc.nodesBetween(minPos, cursor, (node, pos) => {
    if (!node.isText || mdSyntax.isInSet(node.marks) || typoraMarkSignature(node.marks)) {
      segStart = Math.max(segStart, pos + node.nodeSize);
      return;
    }
    if (pos < segStart) segStart = Math.max(pos, minPos);
  });
  // Actually find contiguous unmarked text immediately preceding cursor:
  let runStart = minPos;
  tr.doc.forEach((node, offset) => {
    const end = offset + node.nodeSize;
    if (offset >= cursor || end <= minPos) return;
    if (!node.isText || mdSyntax.isInSet(node.marks) || typoraMarkSignature(node.marks)) {
      if (end <= cursor) runStart = Math.max(runStart, end);
      else valid = false;
    }
  });
  if (!valid || runStart >= cursor) return null;

  const plain = tr.doc.textBetween(runStart, cursor, '', '\ufffc');
  const match = findCompletedInlineMatch(plain);
  if (!match) return null;

  const absFrom = runStart + match.from;
  const absTo = runStart + match.to;
  const mark =
    match.mark === 'link'
      ? schema.marks.link!.create({ href: match.href })
      : schema.marks[match.mark]!.create();
  const nodes = [schema.text(match.text, [mark])];
  if (match.suffix) nodes.push(schema.text(match.suffix));
  tr.replaceWith(absFrom, absTo, nodes);
  const afterPos = absFrom + match.text.length + (match.suffix?.length ?? 0);
  setPos(tr, afterPos);
  tr.setStoredMarks([]);
  return afterPos;
}

export function createTyporaPlugin(options: TyporaOptions = {}): Plugin<TyporaPluginState> {
  return new Plugin<TyporaPluginState>({
    key: typoraKey,
    state: {
      init: (): TyporaPluginState => ({
        focused: false,
        suppressedPos: null,
        lastCursorPos: null,
        headingPrefixLen: 0,
        expanded: null,
      }),
      apply(tr, value): TyporaPluginState {
        const focusMeta = tr.getMeta('typoraFocus');
        const nextFocus = typeof focusMeta === 'boolean' ? focusMeta : value.focused;
        const suppressMeta = tr.getMeta('typoraSuppress');
        let suppressedPos = suppressMeta !== undefined ? (suppressMeta as number | null) : value.suppressedPos;
        if (suppressMeta === undefined && tr.selectionSet && suppressedPos !== tr.selection.from) {
          suppressedPos = null;
        }
        const pieces = scanSyntaxPieces(tr.doc);
        let expanded: ExpandedRange | null = null;
        if (pieces.open && pieces.close && pieces.open.to <= pieces.close.from) {
          const parsed = parseDelimiterPair(pieces.open.text, pieces.close.text);
          if (parsed) {
            expanded = {
              openFrom: pieces.open.from,
              contentFrom: pieces.open.to,
              contentTo: pieces.close.from,
              closeTo: pieces.close.to,
              marks: parsed.marks,
              href: parsed.href,
            };
          }
        }
        const meta = tr.getMeta(typoraKey) as Partial<TyporaPluginState> | undefined;
        return {
          focused: nextFocus,
          suppressedPos,
          lastCursorPos: tr.selection.from,
          headingPrefixLen: pieces.heading ? pieces.heading.to : 0,
          expanded: meta?.expanded !== undefined ? meta.expanded : expanded,
        };
      },
    },
    appendTransaction(transactions, oldState, newState) {
      const pluginState = typoraKey.getState(newState);
      if (!pluginState) return null;
      const focusChanged = transactions.some((t) => t.getMeta('typoraFocus') !== undefined);
      const docChanged = transactions.some((t) => t.docChanged);
      const selectionChanged = transactions.some((t) => t.selectionSet);
      if (!focusChanged && !docChanged && !selectionChanged) return null;
      if (transactions.some((t) => t.getMeta('typoraInternal'))) return null;

      const tr = newState.tr.setMeta('typoraInternal', true).setMeta('addToHistory', false);
      let mutated = false;
      const level = options.headingLevel?.() ?? null;
      let pieces = scanSyntaxPieces(tr.doc);

      // 1. Blur collapses all transient syntax cleanly.
      if (!pluginState.focused) {
        if (pieces.open || pieces.close) {
          collapseExpandedInTr(tr, pieces);
          mutated = true;
        }
        if (pieces.heading) {
          tr.delete(pieces.heading.from, pieces.heading.to);
          mutated = true;
        }
        return mutated ? tr : null;
      }

      // 2. Reconcile heading `# ` prefix while focused.
      if (level) {
        const res = reconcileHeadingPrefix(newState, tr, level, pieces, pluginState.headingPrefixLen, options);
        if (tr.docChanged) mutated = true;
        if (res.converted) return mutated ? tr : null;
      }

      pieces = scanSyntaxPieces(tr.doc);
      const headingLen = pieces.heading ? pieces.heading.to : 0;

      // 3. Verify currently expanded inline pair is still intact, sync link href & inner marks, or unwrap if broken.
      if (pieces.open || pieces.close) {
        const parsed = pieces.open && pieces.close ? parseDelimiterPair(pieces.open.text, pieces.close.text) : null;
        if (!parsed || !pieces.open || !pieces.close || pieces.open.to > pieces.close.from) {
          // Delimiter broken (e.g. user deleted `*` or `)`): turn back into plain literal Markdown text.
          const oldExpanded = pluginState.expanded;
          const start = pieces.open?.from ?? oldExpanded?.openFrom ?? 0;
          const end = pieces.close?.to ?? oldExpanded?.closeTo ?? tr.doc.content.size;
          const mdSyntax = schema.marks.mdSyntax!;
          tr.doc.nodesBetween(headingLen, tr.doc.content.size, (node, offset) => {
            const m = node.isText ? mdSyntax.isInSet(node.marks) : null;
            if (m && m.attrs.role !== 'heading') tr.removeMark(offset, offset + node.nodeSize, mdSyntax);
          });
          const safeEnd = Math.min(end, tr.doc.content.size);
          if (start < safeEnd) {
            for (const m of EXPANDABLE_MARKS) tr.removeMark(start, safeEnd, schema.marks[m]!);
          }
          mutated = true;
          return tr;
        }

        // Keep mdSyntax continuous across any text inserted strictly inside opening/closing delimiters (e.g. editing URL in `](...)`).
        const openMark = schema.marks.mdSyntax!.create({ role: 'open', group: 'inline' });
        const closeMark = schema.marks.mdSyntax!.create({ role: 'close', group: 'inline' });
        if (!tr.doc.rangeHasMark(pieces.open.from, pieces.open.to, openMark)) {
          tr.addMark(pieces.open.from, pieces.open.to, openMark);
          mutated = true;
        }
        tr.doc.nodesBetween(pieces.close.from, pieces.close.to, (node, offset) => {
          if (node.isText && !schema.marks.mdSyntax!.isInSet(node.marks)) {
            tr.addMark(offset, offset + node.nodeSize, closeMark);
            mutated = true;
          }
        });
        tr.doc.nodesBetween(pieces.open.from, pieces.open.to, (node, offset) => {
          if (node.isText && !schema.marks.mdSyntax!.isInSet(node.marks)) {
            tr.addMark(offset, offset + node.nodeSize, openMark);
            mutated = true;
          }
        });

        // Sync expanded marks across inner content `[open.to .. close.from]` (handles typing right at open/close edge or editing URL).
        const innerFrom = pieces.open.to;
        const innerTo = pieces.close.from;
        for (const mName of parsed.marks) {
          const m = schema.marks[mName]!;
          if (!tr.doc.rangeHasMark(innerFrom, innerTo, m)) {
            tr.addMark(innerFrom, innerTo, m.create());
            mutated = true;
          }
        }
        if (parsed.href !== undefined) {
          const linkMark = schema.marks.link!;
          let needsHrefSync = false;
          tr.doc.nodesBetween(innerFrom, innerTo, (child) => {
            if (!child.isText) return;
            const cur = linkMark.isInSet(child.marks);
            if (!cur || cur.attrs.href !== parsed.href) needsHrefSync = true;
          });
          if (needsHrefSync) {
            tr.removeMark(innerFrom, innerTo, linkMark);
            tr.addMark(innerFrom, innerTo, linkMark.create({ href: parsed.href }));
            mutated = true;
          }
        }

        // Collapse if cursor moved outside `[open.from .. close.to]` or user made a cross-boundary selection.
        const { from, to, empty } = tr.selection;
        const stillInside = empty ? from >= pieces.open.from && from <= pieces.close.to : from >= innerFrom && to <= innerTo;
        if (!stillInside) {
          const oldCursor = tr.selection.from;
          const openLen = pieces.open.to - pieces.open.from;
          const closeStart = pieces.close.from;
          const closeLen = pieces.close.to - pieces.close.from;
          collapseExpandedInTr(tr, pieces);
          let nextCursor = oldCursor;
          if (oldCursor >= closeStart + closeLen) nextCursor = oldCursor - openLen - closeLen;
          else if (oldCursor > openLen) nextCursor = Math.max(pieces.open.from, Math.min(oldCursor - openLen, closeStart - openLen));
          else nextCursor = Math.min(oldCursor, tr.doc.content.size);
          setPos(tr, nextCursor);
          mutated = true;
        } else {
          return mutated ? tr : null;
        }
      }

      // 4. Try completing any newly closed Markdown inline token typed in plain text.
      const suppressedAfterInput = tryInlineInputRule(tr, isUserInsertion(transactions), headingLen);
      if (suppressedAfterInput !== null) {
        tr.setMeta('typoraSuppress', suppressedAfterInput);
        return tr;
      }

      // 5. Reveal inline Markdown delimiters if cursor moved into a formatted run cleanly.
      const prevSuppress = oldState.doc.eq(tr.doc) ? pluginState.suppressedPos : null;
      if (tr.selection.empty && prevSuppress !== tr.selection.from) {
        const curPos = tr.selection.from;
        const activeRun = findRunAt(tr.doc, curPos, headingLen);
        if (activeRun) {
          const { open, close } = buildDelimiters(activeRun.marks, activeRun.href);
          const openMark = schema.marks.mdSyntax!.create({ role: 'open', group: 'inline' });
          const closeMark = schema.marks.mdSyntax!.create({ role: 'close', group: 'inline' });
          tr.insert(activeRun.to, schema.text(close, [closeMark]));
          tr.insert(activeRun.from, schema.text(open, [openMark]));
          // Keep cursor on the same letter; if entering right from the outer right edge via Left arrow (`pos === to`), place after closing delimiter so Backspace can remove the closing marker immediately.
          const oldPos = oldState ? typoraKey.getState(oldState)?.lastCursorPos ?? null : null;
          const enteredFromRightEdge = oldPos !== null && oldPos > activeRun.to && curPos === activeRun.to;
          const targetCursor = enteredFromRightEdge ? activeRun.to + open.length + close.length : curPos + open.length;
          setPos(tr, targetCursor);
          tr.setStoredMarks([]);
          return tr;
        }
      }

      return mutated ? tr : null;
    },
    props: {
      handleDOMEvents: {
        focus(view) {
          const st = typoraKey.getState(view.state);
          if (!st?.focused) {
            view.dispatch(view.state.tr.setMeta('typoraFocus', true).setMeta('addToHistory', false));
          }
          return false;
        },
        blur(view) {
          const st = typoraKey.getState(view.state);
          if (st?.focused) {
            view.dispatch(view.state.tr.setMeta('typoraFocus', false).setMeta('typoraSuppress', null).setMeta('addToHistory', false));
          }
          return false;
        },
      },
    },
  });
}

// Removes transient `mdSyntax` markers cleanly before reading canonical offsets or splitting.
export function canonicalCursorPos(state: EditorState, pos: number = state.selection.from): number {
  const mdSyntax = schema.marks.mdSyntax!;
  let delta = 0;
  state.doc.forEach((child, offset) => {
    if (offset >= pos || !child.isText) return;
    if (mdSyntax.isInSet(child.marks)) {
      delta += Math.min(pos, offset + child.nodeSize) - offset;
    }
  });
  return Math.max(0, pos - delta);
}

// Focuses an editor view synchronously as focused with exact canonical target placement.
export function focusWithTypora(view: EditorView, pos: 'start' | 'end' | number, level: number | null) {
  const prefixLen = level ? level + 1 : 0;
  let tr = view.state.tr.setMeta('typoraFocus', true).setMeta('addToHistory', false);
  const st = typoraKey.getState(view.state);
  if (level && !st?.headingPrefixLen) {
    const mdHeading = schema.marks.mdSyntax!.create({ role: 'heading', group: 'heading' });
    tr = tr.insert(0, schema.text(`${'#'.repeat(level)} `, [mdHeading]));
  }
  const docSize = tr.doc.content.size;
  const target =
    pos === 'start'
      ? Math.min(prefixLen, docSize)
      : pos === 'end'
        ? docSize
        : Math.max(0, Math.min(prefixLen + pos, docSize));
  const selection = TextSelection.create(tr.doc, target);
  view.dispatch(tr.setSelection(selection));
  view.focus();
}

export function selectionForCut(state: EditorState, pos: number): Selection {
  return TextSelection.create(state.doc, Math.max(0, Math.min(pos, state.doc.content.size)));
}
