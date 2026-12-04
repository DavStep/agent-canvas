// What the profile page shows for each provider's account.
import type { Provider } from './chat.ts';

export interface UsageWindow { label: string; usedPercent: number | null; resetsAt: number | null }
export interface ProviderAccount {
  provider: Provider; signedIn: boolean; email: string | null; plan: string | null;
  /** Local named login, when this is an additional account profile. */
  profile?: string;
  profileId?: string;
  organization?: string;
  /** Its login could not be checked, e.g. the provider timed out. */
  unavailable?: boolean;
  /** Native subscription credentials are available for canvas conversations. */
  subscription?: boolean;
  /** Manual usage resets remaining, when the provider reports a count. */
  availableResets?: number;
  /** The current account read had no quota snapshot; windows came from earlier CLI events. */
  windowsFromEvents?: boolean;
  windows: UsageWindow[]; note: string | null;   // e.g. "Log in with `claude` then /login"
}
export interface AccountsView { claude: ProviderAccount; codex: ProviderAccount; profiles?: ProviderAccount[] }
