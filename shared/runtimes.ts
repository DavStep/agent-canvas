import type { Provider } from './chat.ts';

export type RuntimeScope = 'canvas' | 'terminal';
export interface RuntimeView {
  provider: Provider;
  scope: RuntimeScope;
  path: string | null;
  version: string | null;
  manager: string;
  action: 'update' | 'chatgpt' | 'canvas' | null;
}
