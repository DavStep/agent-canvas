// The chats the page has open: one engine `open` per chat id however many listeners attach,
// closed on the last closeChat. Chats are named by card id here (Codex: `codex:<thread id>`);
// the engine knows each by its own id.
import { ACP_PREFIX, isAcpCardId } from '../shared/acp.ts';
import { NotYet } from '../server/runs/scheduler.ts';
import type { ChatItem, ChatState, ChatUpdate, ImageRef, SessionProvider } from '../shared/chat.ts';
import { applyUpdate } from '../server/engines/chatLog.ts';
import type { ChatEngine } from '../server/engines/engine.ts';

export interface ChatRoute { engine: ChatEngine; engineId: string }

/** Provider-native thread ids and canvas card ids differ. All chat sends use this routing. */
export function chatRouter(providerFor: (id: string) => SessionProvider | undefined, all: Record<SessionProvider, ChatEngine>) {
  return (id: string): ChatRoute => {
    if (isAcpCardId(id)) return { engine: all.acp, engineId: id.slice(ACP_PREFIX.length) };
    const known = providerFor(id);
    const provider = known && known !== 'acp' ? known : id.startsWith('codex:') ? 'codex' : 'claude';
    return { engine: all[provider], engineId: provider === 'codex' && id.startsWith('codex:') ? id.slice('codex:'.length) : id };
  };
}

export interface ChatHubOptions {
  /** The engine behind a card, and the id that engine knows the session by. */
  route(cardId: string): ChatRoute;
  /** One stream per open chat, shared until its last subscriber leaves. */
  stream(cardId: string): (u: ChatUpdate, state: ChatState | null) => void;
  /** A title for a chat whose engine gives none: the card's name. */
  title?(cardId: string): string;
  /** The app's own notes for a chat, merged in by time (server/chatNotes.ts). */
  notes?(cardId: string, state: ChatState): ChatState;
}

interface OpenChat {
  route: ChatRoute;
  refs: number;
  push: ReturnType<ChatHubOptions['stream']>;
  ready: Promise<void>;
  /** The hub's copy, kept current from the updates; null until the engine has opened it. */
  state: ChatState | null;
}

export class ChatHub {
  private readonly chats = new Map<string, OpenChat>();

  constructor(private readonly opts: ChatHubOptions) {}

  async open(cardId: string): Promise<ChatState> {
    const known = this.chats.get(cardId);
    if (known) {
      known.refs++;
      await known.ready;
      return known.state!;
    }
    const route = this.opts.route(cardId);
    const chat: OpenChat = { route, refs: 1, push: this.opts.stream(cardId), ready: Promise.resolve(), state: null };
    this.chats.set(cardId, chat);
    chat.ready = route.engine.open(route.engineId, (u) => this.forward(cardId, chat, u)).then((state) => {
      chat.state = this.asCard(cardId, state);
    });
    try {
      await chat.ready;
    } catch (err) {
      if (this.chats.get(cardId) === chat) this.chats.delete(cardId);
      throw err;
    }
    if (chat.refs === 0) this.release(cardId, chat); // closed while it opened
    return chat.state!;
  }

  close(cardId: string): void {
    const chat = this.chats.get(cardId);
    if (!chat || chat.refs === 0) return;
    chat.refs--;
    if (chat.refs === 0 && chat.state !== null) this.release(cardId, chat);
  }

  /** The page went away (reload, crash): every chat it had open is closed. */
  closeAll(): void {
    for (const [cardId, chat] of [...this.chats]) {
      chat.refs = 0;
      if (chat.state !== null) this.release(cardId, chat);
    }
  }

  /** A queued worker prompt uses the same engine and settings as an ordinary send. */
  async sendToChat(id: string, text: string, images: ImageRef[], restore: (id: string) => Promise<void>, worker = false) {
    const state = await this.open(id);
    try {
      const { engine, engineId } = this.route(id);
      if (worker && (state.owner === 'elsewhere' || state.turn === 'running' || engine.busy().some(s => s.sessionId === engineId))) {
        throw new NotYet('This worker is active or open in another app.');
      }
      if (!worker && state.owner === 'elsewhere') throw new Error('Close the orchestrator in the other app before delegating to it.');
      await restore(id);
      await engine.send(engineId, text, images);
    } finally { this.close(id); }
  }

  /** The engine for a card: the open chat's, else as routed now. */
  route(cardId: string): ChatRoute {
    return this.chats.get(cardId)?.route ?? this.opts.route(cardId);
  }

  /** The current state of an open chat, or null. */
  state(cardId: string): ChatState | null {
    return this.chats.get(cardId)?.state ?? null;
  }

  private release(cardId: string, chat: OpenChat): void {
    if (this.chats.get(cardId) !== chat) return;
    this.chats.delete(cardId);
    chat.route.engine.close(chat.route.engineId);
  }

  private forward(cardId: string, chat: OpenChat, u: ChatUpdate): void {
    if (this.chats.get(cardId) !== chat) return;
    const update: ChatUpdate = u.op === 'reset' ? { op: 'reset', state: this.asCard(cardId, u.state) } : u;
    if (chat.state !== null) chat.state = applyUpdate(chat.state, update);
    chat.push(update, chat.state);
  }

  /** Shows an app note in the chat if it is open (it is merged in again whenever it opens). */
  note(cardId: string, item: ChatItem): void {
    const chat = this.chats.get(cardId);
    if (!chat || chat.state === null) return;
    const update: ChatUpdate = { op: 'upsert', item };
    chat.state = applyUpdate(chat.state, update);
    chat.push(update, chat.state);
  }

  /** The page knows chats by card id, and an untitled one by its card's name. */
  private asCard(cardId: string, state: ChatState): ChatState {
    const card = { ...state, sessionId: cardId, title: state.title || this.opts.title?.(cardId) || '' };
    return this.opts.notes ? this.opts.notes(cardId, card) : card;
  }
}
