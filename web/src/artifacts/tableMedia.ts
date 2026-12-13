// A comparison can name recordings by their short filenames instead of Markdown links.
// Resolve only whole cells in a media column, against the producing turn's own evidence.
import type { ChatItem } from '../../../shared/chat.ts';
import type { MediaArtifact } from '../../../shared/artifacts.ts';
import { answerBody } from '../../../shared/outcome.ts';
import { markdownToSafe, type Inline } from '../chat/Markdown.tsx';

type Answer = Extract<ChatItem, { kind: 'assistant' }>;
type Cell = { item: string; table: string; row: number; column: number; name?: string; src?: string; kind?: MediaArtifact['kind'] };
export type TableMedia = Map<string, Map<number, { column: number; media: MediaArtifact }[]>>;
const parsed = new WeakMap<Answer, Cell[]>();

function literal(cell: Inline[]): string {
  const node = cell.length === 1 && cell[0];
  if (!node) return '';
  if (node.type === 'strong' || node.type === 'em') return literal(node.children);
  return node.type === 'code' || node.type === 'text' ? node.text.trim() : '';
}

function references(item: Answer): Cell[] {
  const cached = parsed.get(item);
  if (cached) return cached;
  const cells: Cell[] = [];
  for (const table of markdownToSafe(answerBody(item.text))) {
    if (table.type !== 'table') continue;
    table.head.forEach((head, column) => {
      const header = literal(head);
      const video = /^(clip|recording|video)s?$/i.test(header);
      const image = /^(image|screenshot)s?$/i.test(header);
      table.rows.forEach((values, row) => {
        const cell = values[column]!;
        const at = { item: item.id, table: table.source, row, column };
        if (cell.length === 1 && cell[0]?.type === 'media') cells.push({ ...at, src: cell[0].media.src });
        else if (video || image || /^(preview|media)$/i.test(header)) {
          const name = literal(cell);
          if (name) cells.push({ ...at, name, kind: video ? 'video' : image ? 'image' : undefined });
        }
      });
    });
  }
  parsed.set(item, cells);
  return cells;
}

/** Neither the order in the walkthrough nor a matching name elsewhere identifies a row. */
export function tableMediaTargets(items: readonly ChatItem[], visible: Set<string>, turns: Map<string, string>,
  media: MediaArtifact[], owner: (m: MediaArtifact) => string | null, linked: (src: string) => MediaArtifact | undefined) {
  const byTurn = new Map<string, MediaArtifact[]>();
  for (const m of media) {
    const turn = owner(m);
    if (!turn) continue;
    if (!byTurn.has(turn)) byTurn.set(turn, []);
    byTurn.get(turn)!.push(m);
  }
  const targets = new Map<string, Cell | null>();
  for (const item of items) {
    if (item.kind !== 'assistant' || item.streaming || !visible.has(item.id) || !item.text.includes('|')) continue;
    const kept = byTurn.get(turns.get(item.id)!);
    if (!kept) continue;
    for (const cell of references(item)) {
      const path = cell.src ? linked(cell.src) : undefined;
      const matches = kept.filter(m => cell.src ? m.id === path?.id :
        (!cell.kind || cell.kind === m.kind) && (m.name === cell.name || m.name.replace(/\.[^.]+$/, '') === cell.name));
      if (matches.length !== 1) continue;
      const id = matches[0]!.id;
      targets.set(id, targets.has(id) ? null : cell);
    }
  }
  return targets;
}
