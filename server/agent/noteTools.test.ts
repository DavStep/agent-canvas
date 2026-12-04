import { describe, expect, it } from 'vitest';
import { createAguiHub } from '../agui/hub.ts';
import { UI_TOOLS } from '../agui/uiTools.ts';
import { cleanNotes, noteMatches, noteMessageText, type NoteImage } from '../../shared/boardNotes.ts';
import type { Layout, Snapshot } from '../../shared/types.ts';
import { applyLayoutOp } from '../layoutOps.ts';
import { CANVAS_TOOLS, type CanvasApi } from './tools.ts';
import { agentNotePlace } from './noteTools.ts';

const NOW = 1_800_000_000_000;

function fakeApi(opts: { layout?: Layout; noPictures?: boolean } = {}) {
  let layout: Layout = opts.layout ?? { version: 1, zones: [{ id: 'z1', name: 'Launch', kind: 'custom', folder: null, x: 400, y: 300, hueIndex: 0 }], assignments: {} };
  const imported: string[] = [];
  let n = 0;
  const api: CanvasApi = {
    snapshot: () => ({ generatedAt: NOW, demo: false, sessions: [], layout, banners: { claude: null, codex: null } } as Snapshot),
    applyLayout: (op) => { layout = applyLayoutOp(layout, op); },
    startSession: async () => 'x',
    keepAttachments: async () => [],
    findFolders: async () => [],
    folderKind: async () => 'missing',
    openSession: () => {},
    now: () => NOW,
    ...(opts.noPictures ? {} : {
      notes: {
        importFile: async (file: string): Promise<NoteImage> => {
          if (file.endsWith('.txt')) throw new Error(`${file} is not an image file a note can show.`);
          imported.push(file);
          return { id: `ni:${String(++n).padStart(8, '0')}`, src: { kind: 'copy', file: '0123456789abcdef0123456789abcdef.png' }, name: file.slice(file.lastIndexOf('/') + 1) };
        },
      },
    }),
  };
  return { api, imported, layout: () => layout };
}

const run = (api: CanvasApi, name: string, args: Record<string, unknown>) => {
  const tool = CANVAS_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.handler(api, args);
};

describe('the note tools', () => {
  it('create_note writes a free note above the zones, with pictures copied in', async () => {
    const { api, imported, layout } = fakeApi();
    const res = await run(api, 'create_note', { text: '# Ideas\n- [ ] one', images: ['/tmp/a.png'] });
    expect(res.isError).toBe(false);
    const note = layout().notes![0]!;
    expect(res.text).toContain(note.id);
    expect(note).toMatchObject({ text: '# Ideas\n- [ ] one', editedAt: NOW, place: { zone: null } });
    expect(note.place.zone === null && note.place.y < 300).toBe(true);
    expect(note.images?.map((i) => i.name)).toEqual(['a.png']);
    expect(imported).toEqual(['/tmp/a.png']);
  });

  it('create_note puts a note into a zone, and refuses a zone or picture it cannot use', async () => {
    const { api, layout } = fakeApi();
    expect((await run(api, 'create_note', { text: 'x', zoneId: 'z1', color: 2 })).isError).toBe(false);
    expect(layout().notes![0]).toMatchObject({ place: { zone: 'z1', col: 0 }, hueIndex: 2 });
    expect((await run(api, 'create_note', { text: 'x', zoneId: 'nope' })).text).toMatch(/No zone/);
    expect((await run(api, 'create_note', { text: 'x', images: ['rel.png'] })).text).toMatch(/not an absolute path/);
    expect((await run(api, 'create_note', { text: 'x', images: ['/tmp/a.txt'] })).text).toMatch(/not an image/);
    expect(layout().notes).toHaveLength(1);
    const bare = fakeApi({ noPictures: true });
    expect((await run(bare.api, 'create_note', { text: 'x', images: ['/tmp/a.png'] })).isError).toBe(true);
  });

  it('update_note changes text and colour, and adds and removes pictures by name', async () => {
    const { api, layout } = fakeApi();
    await run(api, 'create_note', { text: 'old', images: ['/tmp/a.png', '/tmp/b.png'] });
    const id = layout().notes![0]!.id;
    const res = await run(api, 'update_note', { id, title: 'New title', text: 'new', color: 4, addImages: ['/tmp/c.png'], removeImages: ['a.png'] });
    expect(res.isError).toBe(false);
    expect(layout().notes![0]).toMatchObject({ title: 'New title', text: 'new', hueIndex: 4 });
    expect(layout().notes![0]!.images?.map((i) => i.name)).toEqual(['b.png', 'c.png']);
    expect((await run(api, 'update_note', { id, removeImages: ['zzz.png'] })).text).toMatch(/no picture named zzz.png/);
    expect((await run(api, 'update_note', { id })).text).toMatch(/Nothing to change/);
    expect((await run(api, 'update_note', { id: 'note:ffffffffffffffff', text: 'x' })).text).toMatch(/No note/);
  });

  it('reads every placed caption and preserves image slots when an older caller replaces the body', async () => {
    const { api, layout } = fakeApi();
    await run(api, 'create_note', { title: 'Feedback Notes', text: '- List', images: ['/tmp/a.png'] });
    const { id, images } = layout().notes![0]!;
    const caption = 'nt:000000000001';
    api.applyLayout({ type: 'editNoteBlocks', id, edit: { kind: 'addText', id: caption,
      at: { anchor: images![0]!.id, side: 'right' } }, editedAt: NOW });
    api.applyLayout({ type: 'editNoteBlocks', id, edit: { kind: 'write', id: caption, text: '**Caption**' }, editedAt: NOW });
    const note = layout().notes![0]!;
    expect(noteMatches(note, ['caption', 'a.png'])).toBe(true);
    expect(noteMessageText(note)).toBe('Feedback Notes\n\n- List\n\n**Caption**');
    expect(JSON.parse((await run(api, 'list_notes', { id })).text)[0].text).toBe(note.text);
    await run(api, 'update_note', { id, text: note.text, addImages: ['/tmp/b.png'] });
    expect(layout().notes![0]!.rows!.slice(0, 2)).toEqual(note.rows);
    await run(api, 'update_note', { id, text: 'Entire replacement', removeImages: ['a.png'] });
    const updated = layout().notes![0]!;
    expect(updated.rows).toEqual([[{ id: 'body', text: 'Entire replacement' }], [{ id: updated.images![0]!.id }]]);
    expect(cleanNotes([updated])).toEqual([updated]);
  });

  it('list_notes reads them all or one; delete_note takes one off', async () => {
    const { api, layout } = fakeApi();
    expect((await run(api, 'list_notes', {})).text).toMatch(/no notes/);
    await run(api, 'create_note', { title: 'Shopping', text: 'Buy milk' });
    const id = layout().notes![0]!.id;
    const list = JSON.parse((await run(api, 'list_notes', {})).text) as { id: string; text: string }[];
    expect(list).toEqual([expect.objectContaining({ id, title: 'Shopping', text: 'Buy milk' })]);
    expect((await run(api, 'list_notes', { id: 'note:ffffffffffffffff' })).isError).toBe(true);
    const overview = JSON.parse((await run(api, 'canvas_overview', {})).text) as { notes?: { title: string }[] };
    expect(overview.notes).toEqual([expect.objectContaining({ id, title: 'Shopping' })]);
    expect((await run(api, 'delete_note', { id })).text).toMatch(/Deleted the note "Shopping"/);
    expect(layout().notes).toEqual([]);
  });

  it('free notes step along so none hides another', () => {
    const layout: Layout = { version: 1, zones: [], assignments: {} };
    const a = agentNotePlace(layout, null);
    const b = agentNotePlace({ ...layout, notes: [{ id: 'note:aaaaaaaa', place: a, width: 248, height: 152, title: '', text: '', hueIndex: 6 }] }, null);
    expect(b).not.toEqual(a);
  });
});

it('authors, revises and clears note widgets through the canvas tools without replacing owner edits', async () => {
  const { api, layout } = fakeApi();
  const widget = { blocks: [{ type: 'stats', items: [{ label: 'Checked', value: '4' }] }] };
  const created = await run(api, 'create_note', { title: 'Release checks', text: 'First pass.', widget, images: ['/tmp/a.png'] });
  expect(created.isError).toBe(false);
  const original = layout().notes![0]!;
  const id = original.id;
  api.applyLayout({ type: 'editNoteBlocks', id, edit: { kind: 'write', id: 'body', text: 'Owner annotation' }, editedAt: NOW });
  const revised = { blocks: [{ type: 'table', columns: ['Step', 'Result'], rows: [['Build', 'Passed']] }] };
  expect((await run(api, 'update_note', { id, widget: revised })).isError).toBe(false);
  expect((await run(api, 'update_note', { id, widget: { blocks: [{ type: 'unknown' }] } })).isError).toBe(true);
  await run(api, 'update_note', { id, title: 'Checks today' });
  expect(JSON.parse((await run(api, 'list_notes', { id })).text)[0].widget).toEqual(revised);
  const [reloaded] = cleanNotes(JSON.parse(JSON.stringify(layout().notes)));
  expect(reloaded).toEqual({ ...original, title: 'Checks today', text: 'Owner annotation', widget: revised });
  const [future] = cleanNotes([{ ...reloaded, widget: { blocks: [...revised.blocks, { type: 'future', title: 'Forecast' }] } }]);
  expect(future?.widget?.blocks).toEqual([...revised.blocks, { type: 'text', markdown: 'Forecast (unsupported block).' }]);
  expect(future?.text).toBe('Owner annotation');
  await run(api, 'update_note', { id, widget: null });
  expect(layout().notes![0]).toMatchObject({ id, widget: null, text: 'Owner annotation', images: original.images });
});

it('copies the validated content of an AG-UI render_widget result into the saved note', async () => {
  const { api, layout } = fakeApi();
  const events: string[] = [];
  const hub = createAguiHub({ send: event => { events.push(event.type); return true; } });
  api.ui = { state: hub.state, request: hub.request, addWidget: hub.addWidget };
  const content = { blocks: [{ type: 'text', markdown: 'Release checks passed.' }] };
  const result = await UI_TOOLS.find(t => t.name === 'render_widget')!.handler(api, content);
  const widget = result.text.match(/widget:(w-[a-z0-9-]+)/)?.[1];
  expect(widget).toBeTruthy();
  expect(events).toContain('STATE_DELTA');
  expect((await run(api, 'create_note', { text: 'Release notes', widget })).isError).toBe(false);
  const note = layout().notes![0]!;
  expect(note.widget).toEqual(content);
  delete api.ui;
  expect((await run(api, 'update_note', { id: note.id, widget })).isError).toBe(true);
  expect(layout().notes![0]).toBe(note);
  expect(cleanNotes(JSON.parse(JSON.stringify([note])))).toEqual([note]);
});
