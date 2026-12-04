import { connections, providerOf, type AgentConnection } from '../../shared/agentConnection.ts';
import type { ProviderOptions } from '../../shared/bridge.ts';
import type { Provider } from '../../shared/chat.ts';
import { modelLabel } from '../../shared/modelLabel.ts';
import type { ProjectChoice, ProjectConversation } from '../../shared/projectConversations.ts';
import { profileId } from '../../shared/modelPolicy.ts';

interface ChoiceSource {
  options(provider: Provider): Promise<ProviderOptions>;
  workerReason(provider: Provider): Promise<string | null>;
  connectionReason(connection: AgentConnection): Promise<string | null>;
  hidden?: readonly AgentConnection[];
  saved: readonly ProjectConversation[];
  profile(id: string): string | undefined;
}

/** Read models once per provider. One failed connection must not hide another or strand saved history. */
export async function projectChoices(kind: 'worker' | 'coordinator', source: ChoiceSource): Promise<ProjectChoice[]> {
  const groups = await Promise.all((['codex', 'claude'] as const).map(async provider => {
    let options: ProviderOptions | undefined;
    let error: string | undefined;
    try { options = await source.options(provider); } catch (err) { error = String(err); }
    const backends = kind === 'worker' ? [undefined] : connections.filter(c => providerOf(c) === provider && !source.hidden?.includes(c));
    return (await Promise.all(backends.map(async connection => {
      let reason = error;
      try { reason ??= (await (connection ? source.connectionReason(connection) : source.workerReason(provider))) ?? undefined; }
      catch (err) { reason = String(err); }
      const choices: ProjectChoice[] = [];
      for (const model of (reason ? [] : options?.models) ?? []) {
        for (const effort of model.efforts ?? []) {
          choices.push({ provider, connection, model: model.id, effort, reason, label: modelLabel(provider, model.id, effort, { models: [model] }) });
        }
      }
      if (!choices.length) choices.push({ provider, connection, model: '', effort: '', label: provider === 'claude' ? 'Claude' : 'Codex', reason: reason ?? 'No model and thinking level available.' });
      return choices;
    }))).flat();
  }));
  const choices = groups.flat();
  if (kind === 'coordinator') for (const chat of source.saved) {
    const profile = chat.profile ?? source.profile(chat.id);
    const choice = choices.find(c => c.connection === chat.connection && profileId(c) === profile && !c.chat);
    if (choice) { choice.chat = chat.id; choice.main = !chat.profile; }
    else {
      const provider = providerOf(chat.connection);
      const [model, effort] = profile?.split('|') ?? [];
      choices.push({ provider, connection: chat.connection, model: model ?? '', effort: effort ?? '', label: model ? modelLabel(provider, model, effort) : 'Saved conversation', chat: chat.id, main: !chat.profile });
    }
  }
  const order = (c: ProjectChoice) => c.main ? 0 : c.chat ? 1 : c.reason ? 3 : 2;
  return choices.sort((a, b) => order(a) - order(b));
}
