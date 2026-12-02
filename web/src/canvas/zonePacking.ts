import { createContext } from 'react';

export type PackingMode = 'tidy' | 'arrange';

/** Both controls use the board's existing tidy request and undo history. The shell
 * selects how to pack, and records the label only when a request actually moves zones. */
export const ZonePacking = createContext<{
  mode: PackingMode;
  undoLabel: string;
  moved(mode: PackingMode): void;
}>({ mode: 'tidy', undoLabel: 'Canvas tidied', moved: () => {} });
