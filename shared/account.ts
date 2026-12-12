// What the profile page shows for each provider's account.
import type { Provider } from './chat.ts';

export interface UsageWindow { label: string; usedPercent: number | null; resetsAt: number | null }
export interface ProviderAccount {
  provider: Provider; signedIn: boolean; email: string | null; plan: string | null;
  /** Local named login, when this is an additional account profile. */
  profile?: string;
  profileId?: string;
  /** Opaque identity for validating the selected login when a new session starts. */
  loginBinding?: string;
  organization?: string;
  /** Identity fields from the login response, independently of quota availability. */
  userId?: string;
  organizationId?: string;
  /** Its login could not be checked, e.g. the provider timed out. */
  unavailable?: boolean;
  /** Native subscription credentials are available for canvas conversations. */
  subscription?: boolean;
  /** Manual usage resets remaining, when the provider reports a count. */
  availableResets?: number;
  /** The current account read had no quota snapshot; windows came from earlier CLI events. */
  windowsFromEvents?: boolean;
  /** Time of this profile's response in the interactive account reader. */
  checkedAt?: number;
  /** The quota request failed after identity was confirmed. Missing windows alone do not imply failure. */
  quotaReadFailed?: boolean;
  windows: UsageWindow[]; note: string | null;   // e.g. "Log in with `claude` then /login"
}
export function signedOut(account?: ProviderAccount) {
  return account?.signedIn === false && !account.unavailable;
}

export interface AccountRoute { provider: Provider; profileId?: string }
export function routedAccount(view: AccountsView | null, route?: AccountRoute) {
  if (!view || !route) return undefined;
  return route.profileId ? view.profiles?.find(a => a.provider === route.provider && a.profileId === route.profileId) : view[route.provider];
}

export interface AccountsView { adapterRoutes?: Record<string, AccountRoute>; claude: ProviderAccount; codex: ProviderAccount; profiles?: ProviderAccount[]; nextReadAt?: number }

/** Native login followed by its independently configured profiles. Home aliases are
 * resolved by the account reader. Matching display names alone never imply an alias. */
export function providerAccounts(view: AccountsView, provider: Provider): ProviderAccount[] {
  return [view[provider], ...(view.profiles ?? []).filter(account => account.provider === provider)];
}

/** Keep an open view attached across reorder, but retire it when its login changes. */
export function accountKey(account: ProviderAccount): string {
  return JSON.stringify([account.provider, account.profileId ?? null, account.userId ?? account.email,
    account.organizationId ?? account.organization ?? null]);
}

export type AccountReadMode = 'due' | 'manual' | Provider;
export interface AccountReadRequest { id: string; mode: AccountReadMode }
export type AccountNotice = Provider | 'wake' | { id: string; account: ProviderAccount };

export function loginLabel(account?: ProviderAccount) {
  if (!account) return 'Login not checked';
  if (account.unavailable) return 'Login unavailable';
  if (!account.signedIn) return 'Signed out';
  return account.email ?? account.plan ?? 'Signed in';
}
