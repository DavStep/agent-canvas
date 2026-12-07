import { z } from 'zod';

export const boardId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export const assetId = z.string().regex(/^[a-f0-9]{64}\.(png|jpg|gif|webp|avif|mp4|m4v|mov|ogv|webm)$/);
const name = z.string().trim().min(1).max(100);
export const coordinate = z.number().int().min(0).max(100_000);
/** A design node's size in board units. */
export const extent = z.number().int().min(8).max(20_000);
const text = z.string().max(4000);
export const edge = z.strictObject({ from: boardId, to: boardId });
const source = z.union([
  z.strictObject({ asset: assetId }),
  z.strictObject({ projectFile: z.string().min(1).max(4096) }),
  z.strictObject({ attachment: z.string().min(1).max(4096) }),
  z.strictObject({ session: z.string().min(1).max(512), media: z.string().min(1).max(512) }),
]);

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a #rrggbb colour.');
/** The tokens a frame paints its components with. Stored resolved, so a board never depends on a preset table. */
export const styleTokens = z.strictObject({
  name: z.string().trim().min(1).max(40).optional(),
  canvas: hex, surface: hex, text: hex, muted: hex, accent: hex, onAccent: hex, border: hex,
  radius: z.number().int().min(0).max(40),
  font: z.enum(['sans', 'serif', 'mono', 'rounded']),
  density: z.enum(['compact', 'regular', 'roomy']),
  shadow: z.enum(['none', 'soft', 'strong']),
});
export type StyleTokens = z.infer<typeof styleTokens>;
export const PRESETS = ['graphite', 'paper', 'terminal', 'candy'] as const;
export type Preset = typeof PRESETS[number];
/** A preset and/or token overrides, merged over what the frame already has. */
export const stylePatch = styleTokens.partial().extend({ preset: z.enum(PRESETS).optional() });
export type StylePatch = z.infer<typeof stylePatch>;

export const UI_TYPES = ['button', 'input', 'toggle', 'checkbox', 'chip', 'badge', 'card', 'list', 'tabs', 'heading', 'text', 'progress', 'avatar', 'toolbar'] as const;
export type UiType = typeof UI_TYPES[number];
/** A component drawn locally from its description: what the project's source says it is, never guessed from pixels. */
export const uiSpec = z.strictObject({
  type: z.enum(UI_TYPES),
  label: z.string().max(200).optional(),
  detail: z.string().max(500).optional(),
  items: z.array(z.string().max(80)).max(12).optional(),
  tone: z.enum(['primary', 'secondary', 'ghost', 'danger']).optional(),
  state: z.enum(['default', 'hover', 'focus', 'selected', 'disabled', 'error']).optional(),
  /** Progress in percent; the selected item's index for list and tabs; on (above 0) for toggle and checkbox. */
  value: z.number().min(0).max(100).optional(),
  /** Where it comes from in the project (a file and the element), shown with it. */
  ref: z.string().max(300).optional(),
});
export type UiSpec = z.infer<typeof uiSpec>;
/** A part of an image, as fractions of its width and height. */
export const crop = z.strictObject({
  x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.001).max(1), h: z.number().min(0.001).max(1),
}).refine(c => c.x + c.w <= 1.0001 && c.y + c.h <= 1.0001, 'Keep the crop inside the image.');
export type Crop = z.infer<typeof crop>;
const size = z.strictObject({ w: z.number().int().min(1).max(100_000), h: z.number().int().min(1).max(100_000) });

const nodePatch = z.strictObject({
  id: boardId, text: text.optional(), x: coordinate.optional(), y: coordinate.optional(), source: source.nullable().optional(),
  w: extent.nullable().optional(), h: extent.nullable().optional(),
  kind: z.literal('frame').nullable().optional(),
  parent: boardId.nullable().optional(),
  crop: crop.nullable().optional(),
  ui: uiSpec.partial().nullable().optional(),
  style: stylePatch.nullable().optional(),
});
export const variantPatch = z.strictObject({
  from: boardId, id: boardId, name: name.optional(), style: stylePatch, x: coordinate.optional(), y: coordinate.optional(),
});
export const arrangePatch = z.strictObject({
  frame: boardId, columns: z.number().int().min(1).max(12).optional(), gap: z.number().int().min(0).max(400).optional(),
});
export const patchSchema = z.strictObject({
  id: boardId, name: name.optional(),
  nodes: z.array(nodePatch).max(200).optional(),
  variants: z.array(variantPatch).max(8).optional(),
  arrange: z.array(arrangePatch).max(20).optional(),
  connect: z.array(edge).max(500).optional(), disconnect: z.array(edge).max(500).optional(),
  removeNodes: z.array(boardId).max(200).optional(),
});
export type MindPatch = z.infer<typeof patchSchema>;
export type NodePatch = z.infer<typeof nodePatch>;
export type MediaSource = z.infer<typeof source>;
export const node = z.strictObject({
  id: boardId, x: coordinate, y: coordinate, text, asset: assetId.optional(),
  w: extent.optional(), h: extent.optional(),
  kind: z.literal('frame').optional(),
  /** A frame this node sits in; x and y are then relative to the frame. */
  parent: boardId.optional(),
  crop: crop.optional(),
  ui: uiSpec.optional(),
  style: styleTokens.partial().optional(),
  /** The node this one was copied from, in a style variant. */
  from: boardId.optional(),
  /** An image's natural size in pixels, when its header said. */
  media: size.optional(),
});
export const MAX_NODES = 400;
export const TILE_MIN_W = 320;
export const TILE_MIN_H = 200;
/** A tile shows its board at native size up to this width; wider boards are scaled to it. */
export const TILE_MAX_AUTO = 1200;
/** The tile's title row. */
export const TILE_HEAD = 41;
export const boardSchema = z.strictObject({
  version: z.union([z.literal(1), z.literal(2)]), id: boardId, name, nodes: z.array(node).max(MAX_NODES), connections: z.array(edge).max(500),
});
export type MindBoard = z.infer<typeof boardSchema>;
export type MindNode = z.infer<typeof node>;
export type MindEdge = z.infer<typeof edge>;
/** How a board sits on its project's zone on the canvas: shown or not, and the tile's width (canvas px); its height follows the board. */
export const tileSchema = z.strictObject({
  shown: z.boolean().optional(),
  width: z.number().int().min(TILE_MIN_W).max(4000).optional(),
});
export type BoardTile = z.infer<typeof tileSchema>;
export type BoardSummary = Pick<MindBoard, 'id' | 'name'> & { tile?: BoardTile };
export type Author = 'owner' | 'agent';
/** The latest change that Undo would take back. */
export interface UndoInfo { summary: string; by: Author }
/** A board as the editor and the agent read it: the saved board and what Undo would take back. */
export type BoardView = MindBoard & { undo?: UndoInfo };
export const edgeKey = ({ from, to }: MindEdge) => [from, to].sort().join(':');
export const mediaUrl = (root: string, board: string, asset: string) =>
  'canvas-media://mind-board/?' + new URLSearchParams({ root, board, asset });
/** Pasted or dropped media for a board, with where it goes. */
export interface IncomingMedia { name: string; data: Uint8Array }
export const placement = z.strictObject({ x: z.number().min(0).max(100_000).optional(), y: z.number().min(0).max(100_000).optional(), parent: boardId.optional() });
export type Placement = z.infer<typeof placement>;
/** A board changed (or its tile), by whom, in which project; an editor or tile showing it reads it again. */
export interface BoardChange { id: string; by: Author; root: string }

export interface MindBoardsApi {
  list(root: string): Promise<BoardSummary[]>;
  read(root: string, id: string): Promise<BoardView>;
  update(root: string, patch: MindPatch, by?: Author): Promise<BoardView>;
  undo(root: string, id: string, by?: Author): Promise<BoardView>;
  /** Where a retained copy is on disk, for an agent that reads images by path. */
  assetFile?(root: string, id: string, asset: string): Promise<string>;
}
