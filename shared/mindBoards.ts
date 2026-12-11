import { z } from 'zod';

export const boardId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export const assetId = z.string().regex(/^[a-f0-9]{64}\.(png|jpg|gif|webp|avif|mp4|m4v|mov|ogv|webm)$/);
const name = z.string().trim().min(1).max(100);
export const coordinate = z.number().int().min(0).max(100_000);
/** A design node's size in board units. Version 2 boards keep 8 at least; a hairline needs 1. */
export const extent = z.number().int().min(1).max(20_000);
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

// Version 3: layers in the manner of a design tool. Shapes, styled text, frames inside frames, auto
// layout, components and their instances, variables with modes, and links to code components.
/** A colour, or a board variable by name: `{surface/raised}`. */
export const paint = z.string().regex(/^(#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?|\{[a-z][a-z0-9_./-]{0,63}\})$/, 'Use #rrggbb, #rrggbbaa or {variable}.');
export const FONTS = ['sans', 'serif', 'mono', 'rounded'] as const;
/** A frame's or a shape's own paint. */
export const boxSpec = z.strictObject({
  fill: paint.optional(), stroke: paint.optional(), strokeWidth: z.number().min(0).max(100).optional(),
  radius: z.number().min(0).max(1000).optional(), opacity: z.number().min(0).max(1).optional(),
  shadow: z.enum(['none', 'soft', 'strong']).optional(),
  /** Content outside the frame is hidden. */
  clip: z.boolean().optional(),
});
export type BoxSpec = z.infer<typeof boxSpec>;
export const SHAPES = ['rect', 'ellipse', 'line', 'vector'] as const;
/** Path data only: commands and numbers, nothing an SVG could run. */
const pathData = z.string().max(20_000).regex(/^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]*$/, 'Path data takes SVG path commands and numbers only.');
export const vectorPath = z.strictObject({
  d: pathData, fill: paint.nullable().optional(), stroke: paint.optional(), strokeWidth: z.number().min(0).max(100).optional(),
  rule: z.enum(['nonzero', 'evenodd']).optional(),
});
export const shapeSpec = boxSpec.omit({ clip: true }).extend({
  type: z.enum(SHAPES),
  /** A vector's paths, drawn in its viewBox scaled to the node. */
  paths: z.array(vectorPath).max(64).optional(),
  viewBox: z.tuple([z.number(), z.number(), z.number().positive(), z.number().positive()]).optional(),
});
export type ShapeSpec = z.infer<typeof shapeSpec>;
export const textStyle = z.strictObject({
  size: z.number().min(4).max(400).optional(), weight: z.number().int().min(100).max(900).optional(),
  /** A multiple of the size. */
  lineHeight: z.number().min(0.5).max(4).optional(),
  /** In pixels. */
  letterSpacing: z.number().min(-20).max(50).optional(),
  align: z.enum(['left', 'center', 'right']).optional(), color: paint.optional(), family: z.enum(FONTS).optional(),
  italic: z.boolean().optional(), decoration: z.enum(['none', 'underline', 'strike']).optional(),
});
export type TextStyle = z.infer<typeof textStyle>;
const space = z.number().int().min(0).max(400);
/** A frame that lays its children out in a row or a column, as a design tool's auto layout (CSS flex). */
export const layoutSpec = z.strictObject({
  mode: z.enum(['row', 'column']),
  gap: space.optional(),
  /** All sides, or [top, right, bottom, left]. */
  padding: z.union([space, z.tuple([space, space, space, space])]).optional(),
  /** Cross axis. */
  align: z.enum(['start', 'center', 'end', 'stretch']).optional(),
  /** Main axis. */
  justify: z.enum(['start', 'center', 'end', 'between']).optional(),
  wrap: z.boolean().optional(),
});
export type LayoutSpec = z.infer<typeof layoutSpec>;
/** How a layer's width or height is decided: as set, around its content, or filling its auto-layout parent. */
export const sizingSpec = z.strictObject({ w: z.enum(['fixed', 'hug', 'fill']).optional(), h: z.enum(['fixed', 'hug', 'fill']).optional() });
export type Sizing = z.infer<typeof sizingSpec>;
export const componentSpec = z.strictObject({ name: z.string().trim().min(1).max(100).optional(), description: z.string().max(1000).optional() });
/** What an instance changes in one layer of its component, by that layer's id in the component. */
export const overrideSpec = z.strictObject({
  text: text.optional(), hidden: z.boolean().optional(),
  ui: uiSpec.partial().optional(), font: textStyle.optional(), shape: shapeSpec.partial().optional(), box: boxSpec.optional(),
  style: styleTokens.partial().optional(),
});
export type Override = z.infer<typeof overrideSpec>;
/** Code Connect: the code component a layer is, so generated code uses it. */
export const codeLink = z.strictObject({
  /** The project file it is exported from. */
  source: z.string().min(1).max(500),
  /** Its export name, as it is imported. */
  name: z.string().min(1).max(120).regex(/^[A-Za-z_$][\w$.]*$/, 'Use the component\'s import name.'),
  /** How to use it, when more than `<Name />`. */
  snippet: z.string().max(4000).optional(),
  /** The framework, as a label: React, Vue, SwiftUI. */
  label: z.string().max(40).optional(),
});
export type CodeLink = z.infer<typeof codeLink>;
const varName = z.string().regex(/^[a-z][a-z0-9_./-]{0,63}$/, 'Name variables in lowercase: surface/raised, space.4.');
const modeName = z.string().trim().min(1).max(40);
export const variableSpec = z.strictObject({
  type: z.enum(['color', 'number', 'string']),
  values: z.record(modeName, z.union([z.string().max(200), z.number()])),
  description: z.string().max(300).optional(),
});
export type Variable = z.infer<typeof variableSpec>;
export const variablesSpec = z.strictObject({ modes: z.array(modeName).min(1).max(8), vars: z.record(varName, variableSpec) })
  .refine(v => Object.keys(v.vars).length <= 300, 'A board holds at most 300 variables.');
export type Variables = z.infer<typeof variablesSpec>;
export const variablesPatch = z.strictObject({
  modes: z.array(modeName).min(1).max(8).optional(),
  set: z.record(varName, variableSpec).optional(),
  remove: z.array(varName).max(300).optional(),
});
export const NODE_KINDS = ['frame', 'shape', 'text'] as const;

const nodePatch = z.strictObject({
  id: boardId, text: text.optional(), x: coordinate.optional(), y: coordinate.optional(), source: source.nullable().optional(),
  w: extent.nullable().optional(), h: extent.nullable().optional(),
  kind: z.enum(NODE_KINDS).nullable().optional(),
  parent: boardId.nullable().optional(),
  crop: crop.nullable().optional(),
  ui: uiSpec.partial().nullable().optional(),
  style: stylePatch.nullable().optional(),
  box: boxSpec.nullable().optional(),
  shape: shapeSpec.partial().nullable().optional(),
  font: textStyle.nullable().optional(),
  layout: layoutSpec.partial().nullable().optional(),
  sizing: sizingSpec.nullable().optional(),
  order: z.number().int().min(0).max(100_000).nullable().optional(),
  hidden: z.boolean().nullable().optional(),
  component: componentSpec.nullable().optional(),
  /** On a new frame: make it an instance of this component. null detaches an instance. */
  instanceOf: boardId.nullable().optional(),
  code: codeLink.nullable().optional(),
  mode: modeName.nullable().optional(),
});
export const variantPatch = z.strictObject({
  from: boardId, id: boardId, name: name.optional(), style: stylePatch, x: coordinate.optional(), y: coordinate.optional(),
});
export const arrangePatch = z.strictObject({
  frame: boardId, columns: z.number().int().min(1).max(12).optional(), gap: z.number().int().min(0).max(400).optional(),
});
export const patchSchema = z.strictObject({
  id: boardId, name: name.optional(),
  nodes: z.array(nodePatch).max(500).optional(),
  variants: z.array(variantPatch).max(8).optional(),
  arrange: z.array(arrangePatch).max(20).optional(),
  connect: z.array(edge).max(500).optional(), disconnect: z.array(edge).max(500).optional(),
  removeNodes: z.array(boardId).max(500).optional(),
  variables: variablesPatch.optional(),
});
export type MindPatch = z.infer<typeof patchSchema>;
export type NodePatch = z.infer<typeof nodePatch>;
export type MediaSource = z.infer<typeof source>;
export const node = z.strictObject({
  id: boardId, x: coordinate, y: coordinate, text, asset: assetId.optional(),
  w: extent.optional(), h: extent.optional(),
  kind: z.enum(NODE_KINDS).optional(),
  /** A frame this node sits in; x and y are then relative to the frame. Frames nest. */
  parent: boardId.optional(),
  crop: crop.optional(),
  ui: uiSpec.optional(),
  style: styleTokens.partial().optional(),
  /** The node this one was copied from, in a style variant. */
  from: boardId.optional(),
  /** An image's natural size in pixels, when its header said. */
  media: size.optional(),
  box: boxSpec.optional(),
  shape: shapeSpec.optional(),
  font: textStyle.optional(),
  layout: layoutSpec.optional(),
  sizing: sizingSpec.optional(),
  /** Its place among an auto-layout frame's children. */
  order: z.number().int().min(0).max(100_000).optional(),
  hidden: z.boolean().optional(),
  component: componentSpec.optional(),
  /** This frame is an instance of that component; its layers are kept copies of the component's. */
  instanceOf: boardId.optional(),
  /** By the component layer's id. */
  overrides: z.record(boardId, overrideSpec).optional(),
  code: codeLink.optional(),
  /** The variable mode this frame and what is in it use. */
  mode: modeName.optional(),
});
/** Version 1 and 2 boards hold up to 400 nodes, so older copies can read them. */
export const MAX_NODES = 2000;
export const MAX_NODES_V2 = 400;
export const TILE_MIN_W = 320;
export const TILE_MIN_H = 200;
/** A tile shows its board at native size up to this width; wider boards are scaled to it. */
export const TILE_MAX_AUTO = 1200;
/** A new tile is as tall as its fitted board, up to this; the owner sizes it from there. */
export const TILE_MAX_AUTO_H = 900;
export const TILE_MAX = 4000;
/** The tile's title row. */
export const TILE_HEAD = 41;
export const boardSchema = z.strictObject({
  version: z.union([z.literal(1), z.literal(2), z.literal(3)]), id: boardId, name, nodes: z.array(node).max(MAX_NODES), connections: z.array(edge).max(500),
  variables: variablesSpec.optional(),
});
export type MindBoard = z.infer<typeof boardSchema>;
export type MindNode = z.infer<typeof node>;
export type MindEdge = z.infer<typeof edge>;
/** How a board sits on its project's zone on the canvas: shown or not, and the size the owner gave
    its tile (canvas px). Without one, the tile fits its board. */
export const tileSchema = z.strictObject({
  shown: z.boolean().optional(),
  width: z.number().int().min(TILE_MIN_W).max(TILE_MAX).optional(),
  height: z.number().int().min(TILE_MIN_H).max(TILE_MAX).optional(),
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

/** A comment on a board, on a layer or at a place, kept beside the board (not in its history). */
export const commentSchema = z.strictObject({
  id: z.string().regex(/^c-[a-z0-9]{6,32}$/), text: z.string().trim().min(1).max(4000), by: z.enum(['owner', 'agent']),
  at: z.string().max(40), node: boardId.optional(), x: coordinate.optional(), y: coordinate.optional(),
  /** The comment this answers; a thread is its first comment and the replies to it. */
  replyTo: z.string().max(40).optional(), resolved: z.boolean().optional(),
});
export type BoardComment = z.infer<typeof commentSchema>;
export const commentsFile = z.strictObject({ comments: z.array(commentSchema).max(2000) });
export const commentPatch = z.strictObject({
  add: z.array(z.strictObject({ text: z.string().trim().min(1).max(4000), node: boardId.optional(), x: coordinate.optional(), y: coordinate.optional(), replyTo: z.string().max(40).optional() })).max(50).optional(),
  resolve: z.array(z.string().max(40)).max(200).optional(),
  reopen: z.array(z.string().max(40)).max(200).optional(),
  remove: z.array(z.string().max(40)).max(200).optional(),
});
export type CommentPatch = z.infer<typeof commentPatch>;
/** What the owner has selected on a board, as the board's open editor last said. */
export interface BoardSelection { root: string; board: string; nodes: string[]; at: number }

export interface MindBoardsApi {
  list(root: string): Promise<BoardSummary[]>;
  read(root: string, id: string): Promise<BoardView>;
  update(root: string, patch: MindPatch, by?: Author): Promise<BoardView>;
  undo(root: string, id: string, by?: Author): Promise<BoardView>;
  /** Where a retained copy is on disk, for an agent that reads images by path. */
  assetFile?(root: string, id: string, asset: string): Promise<string>;
  comments?(root: string, id: string): Promise<BoardComment[]>;
  comment?(root: string, id: string, patch: CommentPatch, by: Author): Promise<BoardComment[]>;
}
