// The binding is durable even when the provider's recent-session window drops its thread.
// Serialize the first sends per backend so two callers can't both create a conversation.
import type { BackendKey } from '../../shared/agentConnection.ts';
import type { AgentThread } from '../../shared/types.ts';
import type { SessionsFile } from '../sessionsFile.ts';
import { ProjectHandoffs } from './project.ts';

export class GlobeChats {
  private readonly turns = new ProjectHandoffs();
  constructor(private readonly sessions: SessionsFile) {}

  /** The backend's conversation. A built-in connection with none saved adopts its newest thread
      from before the picker; once the agent has moved between subscriptions, a backend it left
      has none until it moves there again. */
  current(backend: BackendKey, recent: readonly AgentThread[] = []) {
    const saved = this.sessions.globeChat(backend);
    if (saved || this.sessions.switches().some(s => s.slot === 'canvas')) return saved;
    return recent.find(t => t.connection === backend)?.id;
  }

  send(backend: BackendKey, recent: () => readonly AgentThread[], create: () => Promise<string>, resume: (id: string) => Promise<void>) {
    return this.turns.dispatch(backend, async () => {
      const previous = this.current(backend, recent());
      if (previous) {
        if (!this.sessions.globeChat(backend)) await this.sessions.recordGlobeChat(backend, previous);
        await resume(previous);
        return previous;
      }
      const id = await create();
      await this.sessions.recordGlobeChat(backend, id);
      return id;
    });
  }

  /** Runs `work` while no first send on either backend is creating a conversation. */
  exclusive(backends: readonly BackendKey[], work: () => Promise<string>): Promise<string> {
    const [first, ...rest] = backends;
    if (first === undefined) return work();
    return this.turns.dispatch(first, () => this.exclusive(rest.filter(b => b !== first), work));
  }
}
