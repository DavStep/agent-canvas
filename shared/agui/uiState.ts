// The shared UI state of the AG-UI layer (docs/agui.md): one JSON document describing what is on
// screen, read by the canvas agent and changed with RFC 6902 patches (AG-UI's STATE_DELTA). The
// page owns the truth: it enacts the agent's patches through the same calls a click makes, then
// reports what it shows. Patches may touch only the paths below; nothing in here is ever run.
import type { JsonPatchOperation } from '@ag-ui/core';
import type { Widget } from './widgets.ts';

export type PanelSize = 'narrow' | 'medium' | 'wide' | 'full';
export type PanelName = 'agent' | 'session' | 'stage' | 'activity' | 'settings' | 'explorer' | 'preview';
export const PANEL_NAMES: readonly PanelName[] = ['agent', 'session', 'stage', 'activity', 'settings', 'explorer', 'preview'];

export interface ChatPanel { open: boolean; view: 'panel' | 'full'; width: number | null }

export interface StageCardView {
  id: string;
  kind: string;
  /** The session or zone it shows, or the widget id. */
  ref: string | null;
  pinned: boolean;
}

/** A target on the board, as the voice stage names one (web/src/voice/targets.ts). */
export interface BoardTarget { kind: 'session' | 'zone' | 'note' | 'image' | 'preview'; id: string }

export interface BoardFilter {
  /** needs_you, working, interrupted, idle, done. */
  state: string | null;
  zone: string | null;
  query: string | null;
}

/** A predictive preview while the owner types or speaks (web/src/agui/predict.ts). Never real state. */
export interface Ghost {
  source: 'typing' | 'speech';
  intent: string;
  /** Target keys lit softly ("session:<id>", "zone:<id>"). */
  lit: string[];
  /** Where the view glides, if anywhere. */
  focus: BoardTarget | null;
  /** A stage card previewed (a widget). */
  card: Widget | null;
  /** Inline suggestions under the composer. */
  suggestions: { key: string; kind: BoardTarget['kind']; id: string; label: string }[];
}

export interface UiState {
  v: 1;
  open: { session: string | null };
  panels: {
    agent: ChatPanel;
    session: ChatPanel;
    stage: { open: boolean };
    activity: { open: boolean };
    settings: { open: boolean; section: string | null };
    explorer: { zone: string | null };
    preview: { session: string | null };
  };
  stage: { cards: StageCardView[]; lit: string | null };
  board: {
    /** Where the view last glided; `seq` makes the same target a new glide. */
    focus: (BoardTarget & { seq: number }) | { kind: 'fit'; id: null; seq: number } | null;
    lit: string[];
    filter: BoardFilter | null;
  };
  widgets: Record<string, Widget>;
  ghost: Ghost | null;
}

export const EMPTY_UI_STATE: UiState = {
  v: 1,
  open: { session: null },
  panels: {
    agent: { open: false, view: 'panel', width: null },
    session: { open: false, view: 'panel', width: null },
    stage: { open: false },
    activity: { open: false },
    settings: { open: false, section: null },
    explorer: { zone: null },
    preview: { session: null },
  },
  stage: { cards: [], lit: null },
  board: { focus: null, lit: [], filter: null },
  widgets: {},
  ghost: null,
};

/** The roots a patch may touch. */
const ROOTS = new Set(['open', 'panels', 'stage', 'board', 'widgets', 'ghost']);
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_DEPTH = 8;
const MAX_OPS = 200;

export class PatchError extends Error {}

/** A JSON pointer's tokens (RFC 6901), checked against the whitelist. */
export function pointer(path: string): string[] {
  if (typeof path !== 'string' || !path.startsWith('/')) throw new PatchError(`Bad path ${String(path)}`);
  const parts = path.slice(1).split('/').map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (parts.length === 0 || !ROOTS.has(parts[0]!)) throw new PatchError(`The path ${path} is not part of the UI state`);
  if (parts.length > MAX_DEPTH) throw new PatchError(`The path ${path} is too deep`);
  for (const p of parts) if (FORBIDDEN.has(p)) throw new PatchError(`The path ${path} is not allowed`);
  return parts;
}

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Applies a patch (add, remove, replace, test; move and copy are refused) and answers the new
    state. The input is never changed: what the patch touches is copied on the way down. Throws a
    PatchError on a bad path or a failed test, leaving nothing half applied. */
export function applyPatch(state: UiState, ops: readonly JsonPatchOperation[]): UiState {
  if (!Array.isArray(ops)) throw new PatchError('A patch is a list of operations');
  if (ops.length > MAX_OPS) throw new PatchError('The patch is too long');
  let root: Record<string, unknown> = { ...(state as unknown as Record<string, unknown>) };
  for (const op of ops) {
    const parts = pointer(op.path);
    if (op.op === 'test') {
      if (JSON.stringify(read(root, parts)) !== JSON.stringify(op.value)) throw new PatchError(`Test failed at ${op.path}`);
      continue;
    }
    if (op.op !== 'add' && op.op !== 'remove' && op.op !== 'replace') throw new PatchError(`The ${op.op} operation is not supported`);
    root = write(root, parts, op.op, op.op === 'remove' ? undefined : clone((op as { value: unknown }).value));
  }
  return root as unknown as UiState;
}

function read(root: unknown, parts: string[]): unknown {
  let at: unknown = root;
  for (const p of parts) {
    if (Array.isArray(at)) at = at[Number(p)];
    else if (isObject(at)) at = Object.hasOwn(at, p) ? at[p] : undefined;
    else return undefined;
  }
  return at;
}

function write(node: unknown, parts: string[], op: 'add' | 'remove' | 'replace', value: unknown): Record<string, unknown> {
  const [head, ...rest] = parts as [string, ...string[]];
  if (Array.isArray(node)) {
    const list = [...node];
    const index = head === '-' ? list.length : Number(head);
    if (!Number.isInteger(index) || index < 0 || index > list.length) throw new PatchError(`No index ${head}`);
    if (rest.length === 0) {
      if (op === 'add') list.splice(index, 0, value);
      else if (index >= list.length) throw new PatchError(`No index ${head}`);
      else if (op === 'remove') list.splice(index, 1);
      else list[index] = value;
    } else list[index] = write(list[index], rest, op, value);
    return list as unknown as Record<string, unknown>;
  }
  if (!isObject(node)) throw new PatchError(`Nothing at ${head}`);
  const copy: Record<string, unknown> = { ...node };
  if (rest.length === 0) {
    if (op === 'remove') {
      if (!Object.hasOwn(copy, head)) throw new PatchError(`Nothing to remove at ${head}`);
      delete copy[head];
    } else if (op === 'replace' && !Object.hasOwn(copy, head)) throw new PatchError(`Nothing to replace at ${head}`);
    else copy[head] = value;
    return copy;
  }
  if (!Object.hasOwn(copy, head)) throw new PatchError(`Nothing at ${head}`);
  copy[head] = write(copy[head], rest, op, value);
  return copy;
}

const escape = (key: string) => key.replace(/~/g, '~0').replace(/\//g, '~1');

/** The patch that turns `a` into `b`: objects compared key by key, anything else (arrays
    included) replaced whole where it differs. Small and good enough for UI state. */
export function diffState(a: unknown, b: unknown, path = ''): JsonPatchOperation[] {
  if (a === b) return [];
  if (isObject(a) && isObject(b)) {
    const ops: JsonPatchOperation[] = [];
    for (const key of Object.keys(a)) if (!Object.hasOwn(b, key)) ops.push({ op: 'remove', path: `${path}/${escape(key)}` });
    for (const key of Object.keys(b)) {
      const p = `${path}/${escape(key)}`;
      if (!Object.hasOwn(a, key)) ops.push({ op: 'add', path: p, value: clone(b[key]) });
      else ops.push(...diffState(a[key], b[key], p));
    }
    return ops;
  }
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  return [{ op: 'replace', path, value: clone(b) }];
}

/** Target keys, as the voice director names things ("session:<id>"). */
export const targetKey = (kind: string, id: string): string => `${kind}:${id}`;
export function parseTargetKey(key: string): BoardTarget | null {
  const i = key.indexOf(':');
  if (i < 0) return null;
  const kind = key.slice(0, i);
  const id = key.slice(i + 1);
  return (kind === 'session' || kind === 'zone' || kind === 'note' || kind === 'image' || kind === 'preview') && id ? { kind, id } : null;
}
