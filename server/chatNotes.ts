// Small system notes the app adds to a chat, kept apart from the provider's transcript so they
// outlast the engine's copy of the chat and an app relaunch: "Stopped by the project orchestrator:
// …". The chat hub (electron/chats.ts) merges a chat's notes into it by time. chatNotes.json.
import type { WorkerAssignment } from '../shared/types.ts';
import { outcomeText } from '../shared/outcome.ts';
import type { ChatItem, ChatState } from '../shared/chat.ts';
import { loadJson, saveJsonAtomic } from './persist.ts';

type Notice = Extract<ChatItem, { kind: 'notice' }>;
interface NotesFile { version: 1; notes: Record<string, Notice[]> }

/** Notes kept per chat; older ones go first. */
const PER_CHAT = 20;
/** Chats remembered; the least recently noted go first. */
const CHATS = 500;

const isNotice = (v: unknown): v is Notice => {
  const n = v as Notice;
  return typeof n === 'object' && n !== null && n.kind === 'notice' && typeof n.id === 'string' && typeof n.at === 'number'
    && (n.level === 'info' || n.level === 'warn' || n.level === 'error') && typeof n.text === 'string';
};
const isFile = (v: unknown): v is NotesFile =>
  typeof v === 'object' && v !== null && (v as NotesFile).version === 1 && typeof (v as NotesFile).notes === 'object' && (v as NotesFile).notes !== null;

export class ChatNotes {
  private chain: Promise<void> = Promise.resolve();
  private seq = 0;

  private constructor(private readonly file: string | null, private notes: Map<string, Notice[]>, private readonly now: () => number) {}

  /** The notes in `file`, or none kept in memory only (file null: the demo and tests). */
  static async load(file: string | null, now: () => number = Date.now): Promise<ChatNotes> {
    if (file === null) return new ChatNotes(null, new Map(), now);
    const raw = await loadJson<NotesFile>(file, { version: 1, notes: {} }, isFile);
    const notes = new Map<string, Notice[]>();
    for (const [id, list] of Object.entries(raw.notes)) {
      const kept = Array.isArray(list) ? list.filter(isNotice) : [];
      if (kept.length > 0) notes.set(id, kept);
    }
    return new ChatNotes(file, notes, now);
  }

  /** Adds a note to a chat; resolves when it is on disk. */
  add(chatId: string, text: string, level: Notice['level'] = 'info', result?: { key: string; worker: string }): { note: Notice; saved: Promise<void> } {
    const existing = result && this.of(chatId).find(n => n.id === 'worker-result-' + result.key);
    if (existing) return { note: existing, saved: this.save() };
    const note: Notice = { kind: 'notice', id: result ? 'worker-result-' + result.key : `app-note-${this.now().toString(36)}-${++this.seq}`, at: this.now(), level, text: text.slice(0, 1000), ...(result && { worker: result.worker }) };
    const list = [...(this.notes.get(chatId) ?? []), note].slice(-PER_CHAT);
    this.notes.delete(chatId);
    this.notes.set(chatId, list);
    while (this.notes.size > CHATS) this.notes.delete(this.notes.keys().next().value!);
    return { note, saved: this.save() };
  }

  /** Correct only an existing premature receipt. Never replay a notification or revive
      an expired one. The same id updates a chat that was already open during startup. */
  async restoreResults(assignments: readonly WorkerAssignment[], push: (id: string, note: Notice) => void) {
    let changed = false;
    for (const a of assignments) {
      if (!a.evidence || (a.outcome !== 'finished' && a.outcome !== 'blocked')) continue;
      const note = this.of(a.origin).find(n => n.id === 'worker-result-' + a.id && n.worker === a.worker);
      if (note?.text !== 'Worker result · unknown') continue;
      note.text = 'Worker result · ' + a.outcome + '\n' + outcomeText(a.evidence.outcome);
      note.level = a.outcome === 'finished' ? 'info' : 'warn';
      push(a.origin, note);
      changed = true;
    }
    if (changed) await this.save();
  }

  of(chatId: string): readonly Notice[] { return this.notes.get(chatId) ?? []; }

  /** A chat's state with its notes in place by time (a note already there is not added twice). */
  merge(chatId: string, state: ChatState): ChatState {
    const notes = this.of(chatId).filter((n) => !state.items.some((i) => i.id === n.id));
    if (notes.length === 0) return state;
    const items = [...state.items];
    for (const n of notes) {
      const at = items.findIndex((i) => i.at > n.at);
      items.splice(at === -1 ? items.length : at, 0, n);
    }
    return { ...state, items };
  }

  flush(): Promise<void> { return this.chain; }

  private save(): Promise<void> {
    if (this.file === null) return Promise.resolve();
    const file = this.file;
    this.chain = this.chain.catch(() => {}).then(() => saveJsonAtomic(file, { version: 1, notes: Object.fromEntries(this.notes) } satisfies NotesFile));
    return this.chain;
  }
}
