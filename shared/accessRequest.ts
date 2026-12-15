import type { SessionProvider } from './chat.ts';

export const MAX_ACCESS_CHATS = 50;
export type AccessDecision = 'approve' | 'cancel';
export interface AccessRow {
  id: string;
  title: string;
  cwd: string;
  provider: SessionProvider;
  profile?: string;
  current: string;
  busy: boolean;
  status: 'ready' | 'unsupported' | 'unchanged' | 'applied' | 'stale' | 'failed';
  detail?: string;
}
export const awaitingAccess = (view?: AccessRequest | null) => view?.status === 'pending' || view?.status === 'applying';

export interface AccessRequest {
  id: string;
  origin: string;
  folder: string;
  status: 'pending' | 'applying' | 'complete' | 'cancelled' | 'expired';
  rows: AccessRow[];
}
