import { z } from 'zod';

export const boardId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export const assetId = z.string().regex(/^[a-f0-9]{64}\.(png|jpg|gif|webp|avif|mp4|m4v|mov|ogv|webm)$/);
const name = z.string().trim().min(1).max(100);
export const coordinate = z.number().int().min(0).max(100_000);
const text = z.string().max(4000);
export const edge = z.strictObject({ from: boardId, to: boardId });
const source = z.union([
  z.strictObject({ asset: assetId }),
  z.strictObject({ projectFile: z.string().min(1).max(4096) }),
  z.strictObject({ attachment: z.string().min(1).max(4096) }),
  z.strictObject({ session: z.string().min(1).max(512), media: z.string().min(1).max(512) }),
]);
export const patchSchema = z.strictObject({
  id: boardId, name: name.optional(),
  nodes: z.array(z.strictObject({
    id: boardId, text: text.optional(), x: coordinate.optional(), y: coordinate.optional(), source: source.nullable().optional(),
  })).max(200).optional(),
  connect: z.array(edge).max(500).optional(), disconnect: z.array(edge).max(500).optional(),
  removeNodes: z.array(boardId).max(200).optional(),
});
export type MindPatch = z.infer<typeof patchSchema>;
export type MediaSource = z.infer<typeof source>;
const node = z.strictObject({ id: boardId, x: coordinate, y: coordinate, text, asset: assetId.optional() });
export const boardSchema = z.strictObject({
  version: z.literal(1), id: boardId, name, nodes: z.array(node).max(200), connections: z.array(edge).max(500),
});
export type MindBoard = z.infer<typeof boardSchema>;
export type MindNode = z.infer<typeof node>;
export type MindEdge = z.infer<typeof edge>;
export type BoardSummary = Pick<MindBoard, 'id' | 'name'>;
export const edgeKey = ({ from, to }: MindEdge) => [from, to].sort().join(':');
export const mediaUrl = (root: string, board: string, asset: string) =>
  'canvas-media://mind-board/?' + new URLSearchParams({ root, board, asset });

export interface MindBoardsApi {
  list(root: string): Promise<BoardSummary[]>;
  read(root: string, id: string): Promise<MindBoard>;
  update(root: string, patch: MindPatch): Promise<MindBoard>;
}
