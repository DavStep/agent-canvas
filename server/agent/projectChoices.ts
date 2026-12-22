import { AGENT_CONNECTIONS, backendKey, connections, providerOf, subscriptionReady, type AgentConnection, type BackendChoice } from '../../shared/agentConnection.ts';
import type { ProviderAccount } from '../../shared/account.ts';
import { isBlockingBanner } from '../../shared/banners.ts';
import type { ProviderOptions } from '../../shared/bridge.ts';
import type { Provider } from '../../shared/chat.ts';
import { modelLabel } from '../../shared/modelLabel.ts';
import { historicalOrchestrator, primaryOrchestrator, type ProjectChoice, type ProjectConversation } from '../../shared/projectConversations.ts';
import { profileId } from '../../shared/modelPolicy.ts';

/** Why a built-in connection cannot start a conversation now, or null. `account` is its subscription
    login as read (absent for an API key). A login that could not be read is not called signed out:
    the menus would otherwise tell the owner to sign in while Account shows them signed in. */
export function connectionBlock(connection: AgentConnection, { account, missingKey, banner }: {
  account?: ProviderAccount; missingKey: boolean; banner: string | null;
}): string | null {
  const name = AGENT_CONNECTIONS[connection];
  if (account?.unavailable) return `Could not verify your ${name}. Refresh Account and try again.`;
  if (account && !subscriptionReady(account)) return `Sign in to your ${name} to start a conversation.`;
  if (missingKey) return `Add your ${name} key in Profile to start a conversation.`;
  return banner && isBlockingBanner(banner) ? banner : null;
}

/** A named profile's adapter as an orchestrator backend. `reason`: shown, but not startable now. */
export interface ProfileBackend { agent: string; provider: Provider; account: string; reason?: string }

interface ChoiceSource {
  options(provider: Provider, agent?: string, apiKeyAuth?: boolean): Promise<ProviderOptions>;
  workerReason(provider: Provider): Promise<string | null>;
  connectionReason(connection: AgentConnection): Promise<string | null>;
  hidden?: readonly AgentConnection[];
  /** Whether the connection's key or subscription is there now. One that was removed is no choice at all. */
  connected?(connection: AgentConnection): Promise<boolean>;
  /** Named subscription profiles that can run an orchestrator through their adapter, signed in now. */
  profiles?(): Promise<ProfileBackend[]>;
  /** The login a built-in connection runs on, as the owner knows it ("Claude · name@example.com"). */
  account?(connection: AgentConnection): Promise<string | undefined>;
  saved: readonly ProjectConversation[];
  /** The conversation the menu was opened from. It stays listed (checked) even when its login is
      gone, so the menu never hides which orchestrator is open or marks another one as current. */
  current?: string;
  profile(id: string): string | undefined;
}

/** Read models once per login. One failed connection must not hide another or strand saved history.
 * A removed connection (its key deleted, its login signed out) offers nothing, its saved chats included,
 * until it is connected again. */
export async function projectChoices(kind: 'worker' | 'coordinator', source: ChoiceSource): Promise<ProjectChoice[]> {
  const profiles = kind === 'coordinator' ? await source.profiles?.().catch(() => []) ?? [] : [];
  const groups = await Promise.all((['codex', 'claude'] as const).map(async provider => {
    let options: ProviderOptions | undefined;
    let error: string | undefined;
    try { options = await source.options(provider); } catch (err) { error = String(err); }
    const shown = kind === 'worker' ? [] : connections.filter(c => providerOf(c) === provider && !source.hidden?.includes(c));
    const live = await Promise.all(shown.map(c => source.connected ? source.connected(c).catch(() => true) : true));
    const backends: Array<{ connection?: AgentConnection; agent?: string; account?: string; reason?: string }> = kind === 'worker' ? [{}]
      : await Promise.all(shown.filter((_, i) => live[i]).map(async connection =>
        ({ connection, account: await source.account?.(connection).catch(() => undefined) })));
    if (kind === 'coordinator') for (const p of profiles.filter(p => p.provider === provider)) {
      backends.push({ connection: `${provider}-login`, agent: p.agent, account: p.account, reason: p.reason });
    }
    return (await Promise.all(backends.map(async ({ connection, agent, account, reason: known }) => {
      let offered = options;
      const api = connection === 'claude-api';
      let reason = known ?? (agent || api ? undefined : error);
      if ((agent || api) && !reason) {
        try { offered = await source.options(provider, agent, api); } catch (err) { reason = String(err); }
      }
      try { reason ??= (await (agent ? null : connection ? source.connectionReason(connection) : source.workerReason(provider))) ?? undefined; }
      catch (err) { reason = String(err); }
      const at = { provider, connection, ...(agent && { agent }), ...(account && { account }) };
      const choices: ProjectChoice[] = [];
      for (const model of (reason ? [] : offered?.models) ?? []) {
        for (const effort of model.efforts ?? []) {
          choices.push({ ...at, model: model.id, effort, reason, label: modelLabel(provider, model.id, effort, { models: [model] }) });
        }
      }
      if (!choices.length) choices.push({ ...at, model: '', effort: '', label: provider === 'claude' ? 'Claude' : 'Codex', reason: reason ?? 'No model and thinking level available.' });
      return choices;
    }))).flat();
  }));
  const choices = groups.flat();
  const backend = (c: { connection?: AgentConnection; agent?: string }) => `${c.connection}|${c.agent ?? ''}`;
  const offered = new Set(choices.map(backend));
  if (kind === 'coordinator') for (const chat of source.saved) {
    // A conversation the orchestrator moved on from (Switch subscription) is history, not a choice.
    if (historicalOrchestrator(chat) && chat.id !== source.current) continue;
    const gone = !offered.has(backend(chat));
    if (gone && chat.id !== source.current) continue;
    const profile = chat.profile ?? source.profile(chat.id);
    const choice = choices.find(c => backend(c) === backend(chat) && profileId(c) === profile && !c.chat);
    if (choice) { choice.chat = chat.id; choice.main = primaryOrchestrator(chat); }
    else {
      const provider = providerOf(chat.connection);
      const [model, effort] = profile?.split('|') ?? [];
      const account = choices.find(c => backend(c) === backend(chat))?.account;
      choices.push({ provider, connection: chat.connection, ...(chat.agent && { agent: chat.agent }), ...(account && { account }),
        model: model ?? '', effort: effort ?? '', label: model ? modelLabel(provider, model, effort) : 'Saved conversation', chat: chat.id, main: primaryOrchestrator(chat),
        ...(gone && { reason: chat.agent ? 'This profile is signed out or was removed.' : `Your ${AGENT_CONNECTIONS[chat.connection]} is signed out or was removed.` }) });
    }
  }
  const order = (c: ProjectChoice) => c.main ? 0 : c.chat ? 1 : c.reason ? 3 : 2;
  return choices.sort((a, b) => order(a) - order(b));
}

type BackendSource = Pick<ChoiceSource, 'connectionReason' | 'hidden' | 'connected' | 'profiles' | 'account'>;

/** Every login an orchestrator can move its conversation to (Switch subscription), the same for the
    canvas agent and each project's: the connections that are enabled and connected (a login that
    could not be read stays, with its reason), then the named subscription profiles. One failed
    check never hides another backend. */
export async function backendChoices(source: BackendSource): Promise<BackendChoice[]> {
  const shown = connections.filter(c => !source.hidden?.includes(c));
  const live = await Promise.all(shown.map(c => source.connected ? source.connected(c).catch(() => true) : true));
  const builtIn = await Promise.all(shown.filter((_, i) => live[i]).map(async (connection): Promise<BackendChoice> => {
    const [reason, account] = await Promise.all([
      source.connectionReason(connection).catch((err: unknown) => String(err)),
      source.account?.(connection).catch(() => undefined),
    ]);
    return { key: connection, connection, provider: providerOf(connection), name: AGENT_CONNECTIONS[connection],
      ...(account && { account }), ...(reason && { reason }) };
  }));
  const profiles = await source.profiles?.().catch(() => []) ?? [];
  const named = profiles.map((p): BackendChoice => {
    const backend = { connection: `${p.provider}-login` as const, agent: p.agent };
    return { key: backendKey(backend), ...backend, provider: p.provider, name: p.account, ...(p.reason && { reason: p.reason }) };
  });
  return [...builtIn, ...named];
}
