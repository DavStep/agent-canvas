import type { Provider } from './chat.ts';

export type RuntimeScope = 'canvas' | 'terminal';
export type RuntimeAvailability =
  | { state: 'available'; target: string }
  | { state: 'current' }
  | { state: 'unknown' | 'managed' | 'pinned'; reason: string };

export interface RuntimeView {
  provider: Provider;
  scope: RuntimeScope;
  path: string | null;
  version: string | null;
  manager: string;
  availability: RuntimeAvailability;
  action: 'update' | 'chatgpt' | 'canvas' | null;
}
