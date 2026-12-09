// Only the small editor state is kept across a panel switch or renderer reload.
// Provider turns, callbacks, and password fields never enter storage.
import { useEffect, useMemo, useSyncExternalStore } from 'react';

interface Field {
  text?: string;
  picked?: string[];
  otherOn?: boolean;
  confirmed?: string;
  sent?: boolean;
  /** The flow's own field ('#'): the question on screen, and whether the owner set them aside. */
  step?: number;
  dismissed?: boolean;
}
type Fields = Record<string, Field>;
const empty: Field = {};
const open = new Map<string, QuestionDraft>();
export const questionKey = (session: string, item: string) => 'agent-canvas.questions.' + JSON.stringify([session, item]);

export function hasQuestionDraft(key: string): boolean {
  if (open.get(key)?.touched) return true;
  try { return !!sessionStorage.getItem(key); } catch { return false; }
}

class QuestionDraft {
  fields: Fields = Object.create(null);
  busy = new Set<string>();
  errors = new Map<string, string>();
  touched = false;
  private listeners = new Set<() => void>();
  private revision = 0;
  constructor(private key?: string) {
    try {
      if (key) this.fields = JSON.parse(sessionStorage.getItem(key) ?? '{}') ?? {};
    } catch { /* storage unavailable */ }
  }
  read = () => this.revision;
  subscribe = (listener: () => void) => {
    if (this.key) open.set(this.key, this);
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); this.release(); };
  };
  private release() {
    if (this.key && !this.busy.size && !this.listeners.size && open.get(this.key) === this) open.delete(this.key);
  }
  private notify() { this.revision++; this.listeners.forEach(f => f()); }
  field(id: string): Field { return Object.hasOwn(this.fields, id) ? this.fields[id]! : empty; }
  edit(id: string, field: Field) {
    this.touched = true;
    this.fields = { ...this.fields, [id]: field };
    try { if (this.key) sessionStorage.setItem(this.key, JSON.stringify(this.fields)); } catch { /* memory only */ }
    this.notify();
  }
  clear() {
    this.fields = Object.create(null);
    this.touched = false;
    try { if (this.key) sessionStorage.removeItem(this.key); } catch { /* memory only */ }
    this.notify();
  }
  async deliver(id: string, send: () => Promise<void>) {
    if (this.busy.has(id)) return;
    this.busy.add(id);
    this.errors.delete(id);
    this.notify();
    try { await send(); }
    catch (e) { this.errors.set(id, e instanceof Error ? e.message : String(e)); }
    finally { this.busy.delete(id); this.notify(); this.release(); }
  }
}

export type QuestionDraftEditor = QuestionDraft;

export function useQuestionDraft(key?: string, settled = false) {
  const draft = useMemo(() => (key && open.get(key)) || new QuestionDraft(key), [key]);
  useSyncExternalStore(draft.subscribe, draft.read, draft.read);
  useEffect(() => { if (settled) draft.clear(); }, [draft, settled]);
  return draft;
}
