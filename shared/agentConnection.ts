import type { AccountsView, ProviderAccount } from './account.ts';
import type { Provider } from './chat.ts';

export const AGENT_CONNECTIONS = {
  'claude-api': 'Claude API', 'codex-api': 'Codex API',
  'claude-login': 'Claude subscription', 'codex-login': 'Codex subscription',
} as const;
export type AgentConnection = keyof typeof AGENT_CONNECTIONS;
// Dot is a portrait. Reserve its identity until there is a transport to bind.
export const GLOBE_BACKENDS = { ...AGENT_CONNECTIONS, dot: 'Dot' } as const;
export const isAgentConnection = (v: unknown): v is AgentConnection =>
  typeof v === 'string' && Object.hasOwn(AGENT_CONNECTIONS, v);
export const connections = Object.keys(GLOBE_BACKENDS).filter(isAgentConnection);
export const providerOf = (c: AgentConnection): Provider => c.startsWith('codex') ? 'codex' : 'claude';
export const usesAgentKey = (c: AgentConnection) => c.endsWith('-api');
export const subscriptionReady = (a?: ProviderAccount) => !!a?.signedIn && (a.subscription ??
  (!!(a.plan || a.email) && !['API key', 'Amazon Bedrock', 'Google Cloud'].includes(a.plan ?? '')));
export function configured(c: AgentConnection, keys: Partial<Record<Provider, boolean>>, accounts: AccountsView | null) {
  const provider = providerOf(c);
  return usesAgentKey(c) ? !!keys[provider] : subscriptionReady(accounts?.[provider]);
}

export function agentDirectory(root: string, connection: AgentConnection): string {
  return connection === 'claude-login' ? root : `${root}/${connection}`;
}
export function directoryConnection(root: string | null | undefined, cwd: string) {
  return root ? connections.find(c => cwd === agentDirectory(root, c)) : undefined;
}
/** The canvas agent's folder on a named subscription profile (an ACP agent id). */
export function profileDirectory(root: string, agent: string): string {
  return `${root}/profiles/${agent}`;
}
const PROFILE_ID = /^[A-Za-z0-9._-]{1,128}$/;
/** The profile (ACP agent id) whose canvas agent folder this is, if it is one. */
export function directoryProfile(root: string | null | undefined, cwd: string): string | undefined {
  if (!root || !cwd.startsWith(`${root}/profiles/`)) return undefined;
  const id = cwd.slice(root.length + '/profiles/'.length);
  return PROFILE_ID.test(id) && id !== '.' && id !== '..' ? id : undefined;
}
export function isAgentDirectory(root: string | null | undefined, cwd: string): boolean {
  return directoryConnection(root, cwd) !== undefined || directoryProfile(root, cwd) !== undefined;
}

/** Where an orchestrator runs: a connection, and for a named subscription profile its adapter
    (an ACP agent id), which runs on that profile's login. */
export interface OrchestratorBackend { connection: AgentConnection; agent?: string }
/** One string per backend, for maps and menus: the connection, or `<connection>|<agent id>`. */
export type BackendKey = string;
export const backendKey = (b: OrchestratorBackend): BackendKey => b.agent ? `${b.connection}|${b.agent}` : b.connection;
export function parseBackendKey(key: unknown): OrchestratorBackend | null {
  if (typeof key !== 'string' || key.length > 200) return null;
  const [connection, agent, ...rest] = key.split('|');
  if (rest.length || !isAgentConnection(connection)) return null;
  if (agent === undefined) return { connection };
  // A named profile runs on a subscription login, never on an API key.
  return PROFILE_ID.test(agent) && !usesAgentKey(connection) ? { connection, agent } : null;
}
export const sameBackend = (a: OrchestratorBackend, b: OrchestratorBackend) => backendKey(a) === backendKey(b);

/** A backend an orchestrator can move to, as the Switch menus list it. */
export interface BackendChoice extends OrchestratorBackend {
  key: BackendKey;
  provider: Provider;
  /** What the owner calls it: "Codex subscription", "Claude · Work". */
  name: string;
  /** The login's address, when known ("Codex · name@example.com"). */
  account?: string;
  /** Why it cannot take the conversation now; shown, not offered. */
  reason?: string;
}
