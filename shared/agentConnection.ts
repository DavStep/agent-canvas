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
export function isAgentDirectory(root: string | null | undefined, cwd: string): boolean {
  return directoryConnection(root, cwd) !== undefined;
}
