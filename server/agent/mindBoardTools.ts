// The project agent's mind-board and design-board tools: list and read a board (with an outline
// and the files of its images), edit it in one atomic batch, and undo the latest change.
import { z } from 'zod';
import { outline } from '../../shared/designBoard.ts';
import { boardId, patchSchema, PRESETS, UI_TYPES, type MindBoardsApi } from '../../shared/mindBoards.ts';
import type { define as defineTool } from './tools.ts';

type Define = typeof defineTool;
type Artifacts = (root: string, session: string) => Promise<{ session: string; media: string; name: string; kind: string }[]>;
const done = (value: unknown) => ({ text: JSON.stringify(value), isError: false });

export const DESIGN_GUIDE = [
  'Design sheets: a node with kind:"frame" is a labelled frame; give nodes parent:<frame id> to put them in it (x/y are then relative to the frame).',
  `A component is a node with ui:{type,label,detail,items,tone,state,value,ref}, drawn locally from that description (types: ${UI_TYPES.join(', ')}); set ui.ref to the project file and element it comes from.`,
  'A part of a screenshot is a node with source:{asset} (or a new source) plus crop:{x,y,w,h} as fractions of the image; it stays pixels, so call it a region, not a component with layers.',
  'w/h size a node (images keep their ratio from w). arrange:[{frame,columns?,gap?}] lays a frame out as a labelled grid.',
  `variants:[{from:<frame>,id:<new frame>,style:{preset?,…tokens}}] copies a frame and its parts beside it with ids "<new frame>-<part id>", leaving the source untouched; presets: ${PRESETS.join(', ')}; tokens: canvas, surface, text, muted, accent, onAccent, border (#rrggbb), radius, font (sans|serif|mono|rounded), density (compact|regular|roomy), shadow (none|soft|strong).`,
  'A node or frame style:{…} changes its tokens; removeNodes on a frame removes its parts too.',
].join(' ');

export function mindBoardTools(define: Define, folder: string, boards: MindBoardsApi, artifacts?: Artifacts) {
  return [
    define({ name: 'read_mind_board', description: 'List this project’s mind boards, read one by id, or give a project session id to list its available artifact media references. A board read also has `outline` (frames, their parts, positions and sizes), `files` (each image copy’s path, to look at it) and `undo` (the change undo_mind_board would take back).',
      shape: { id: boardId.optional(), session: z.string().min(1).max(512).optional() }, safe: true, readOnly: true,
      handler: async (_, { id, session }) => {
        if (session) return done(await artifacts?.(folder, session));
        if (!id) return done(await boards.list(folder));
        const board = await boards.read(folder, id);
        const files: Record<string, string> = {};
        if (boards.assetFile) for (const n of board.nodes) if (n.asset && !/\.(mp4|m4v|mov|ogv|webm)$/.test(n.asset)) files[n.asset] ??= await boards.assetFile(folder, id, n.asset);
        return done({ ...board, outline: outline(board), files });
      } }),
    define({ name: 'upsert_mind_board', description: 'Create a named local visual board or edit it by stable id, in one atomic batch the owner sees at once: each board shows as a tile in the project’s zone on the canvas unless the owner hid it. Send partial nodes and undirected connect/disconnect pairs; removeNodes removes incident edges. New nodes use a grid unless x/y are supplied. A source takes {session,media} from read_mind_board, {attachment} for a kept project handoff, {projectFile} relative to the project, or {asset} from this board. Omit fields to preserve owner edits; null clears one. ' + DESIGN_GUIDE,
      shape: patchSchema.shape, safe: false,
      handler: async (_, patch) => done(await boards.update(folder, patch, 'agent')) }),
    define({ name: 'undo_mind_board', description: 'Take back the latest change to a board (the owner’s or an agent’s), as read_mind_board’s `undo` names it. Nodes changed again since are left as they are.',
      shape: { id: boardId }, safe: false,
      handler: async (_, { id }) => done(await boards.undo(folder, id, 'agent')) }),
  ];
}
