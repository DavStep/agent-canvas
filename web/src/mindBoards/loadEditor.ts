import type { BoardView } from '../../../shared/mindBoards.ts';

// The library can list boards without loading the editor. Fetch the editor in
// parallel with the first visible tile or the board opened from the library.
export async function loadEditor(view: Promise<BoardView>) {
  const [board, { BoardEditor }] = await Promise.all([view, import('./BoardEditor.tsx')]);
  return { board, BoardEditor };
}

export type OpenBoard = Awaited<ReturnType<typeof loadEditor>>;
