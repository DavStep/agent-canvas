// The binding is durable even when the provider's recent-session window drops its thread.
// Serialize the first sends per connection so two callers can't both create a conversation.
import type { AgentConnection } from '../../shared/agentConnection.ts';
import type { AgentThread } from '../../shared/types.ts';
import type { SessionsFile } from '../sessionsFile.ts';
import { ProjectHandoffs } from './project.ts';

export class GlobeChats {
  private readonly turns = new ProjectHandoffs();
  constructor(private readonly sessions: SessionsFile) {}

  current(connection: AgentConnection, recent: readonly AgentThread[] = []) {
    return this.sessions.globeChat(connection) ?? recent.find(t => t.connection === connection)?.id;
  }

  send(connection: AgentConnection, recent: () => readonly AgentThread[], create: () => Promise<string>, resume: (id: string) => Promise<void>) {
    return this.turns.dispatch(connection, async () => {
      const previous = this.current(connection, recent());
      if (previous) {
        if (!this.sessions.globeChat(connection)) await this.sessions.recordGlobeChat(connection, previous);
        await resume(previous);
        return previous;
      }
      const id = await create();
      await this.sessions.recordGlobeChat(connection, id);
      return id;
    });
  }
}
