import type { SafetyLevel } from './safety.ts';

/** The operation and its dependency transfer live in runs.json alongside the affected edges. */
export interface WorkerTakeover {
  source: string;
  at: number;
  run: string;
  waits: string[];
  /** Project capacity can be keyed by the parent project of a dedicated checkout. */
  folder: string;
  allocating?: true;
  /** The native thread allocated for this operation, saved before turn/start. */
  candidate?: string;
  dispatchAt?: number;
  /** Only set after Codex accepted the operation's submission. */
  target?: string;
}

export interface TakeoverPreview {
  digest: string;
  cwd: string;
  safety: SafetyLevel;
  mode: string;
  prompt: string;
  waits: { id: string; title: string }[];
}

export interface TakeoverLink {
  run: string;
  source: string;
  at: number;
  target?: string;
  candidate?: string;
  allocating?: true;
  sent?: boolean;
  status: 'waiting' | 'starting' | 'started' | 'failed';
  error?: string;
}

export function completedReplacement(card: import('./types.ts').SessionView, sent: number): boolean {
  // Codex indexes timestamps in whole seconds. The thread was newly allocated for this
  // submission. An empty thread, a stopped turn or an approval can never settle a moved wait.
  return card.rawStatus === 'completed' && card.stateSince >= Math.floor(sent / 1000) * 1000
    && (card.state === 'idle' || card.need === 'reply') && !card.askedInAnswer
    && !!card.lastAnswer?.trim();
}
