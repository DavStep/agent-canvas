// The canvas_design tools through the hub a session reaches, over the real board store: the
// owner's selection as the default target, code and variables for a layer, a screenshot as an
// image, Code Connect, comments, Strict's question before an edit, diagrams, SVGs and rules.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createMindBoards } from '../../electron/mindBoards.ts';
import type { BoardSelection } from '../../shared/mindBoards.ts';
import { DesignMcpHub } from './hub.ts';
import { diagramPatch } from './diagram.ts';
import { DESIGN_TOOLS, type DesignHost } from './tools.ts';

const tmp: string[] = [];
afterEach(async () => { for (const dir of tmp.splice(0)) await fs.rm(dir, { recursive: true, force: true }); });

async function setup(strict = false, answer: 'allow' | 'deny' = 'allow') {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'design-tools-')));
  tmp.push(dir);
  const root = path.join(dir, 'project');
  await fs.mkdir(path.join(root, 'art'), { recursive: true });
  await fs.copyFile(path.resolve('build/icon.png'), path.join(root, 'art/hero.png'));
  await fs.writeFile(path.join(root, 'art/star.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="48" height="48"><script>alert(1)</script><path d="M12 2l3 7h7l-6 4 2 7-6-4-6 4 2-7-6-4h7z" fill="#ffcc00"/></svg>');
  const boards = createMindBoards({ dataDir: path.join(dir, 'boards'), roots: () => [root], pick: async () => [],
    attachment: async () => null, artifact: async () => null, fetchFile: async () => new Response(null) });
  let selection: BoardSelection | null = null;
  const asked: string[] = [];
  const host: DesignHost = {
    boards, root: async cwd => cwd.startsWith(root) ? root : null, selection: async () => selection,
    render: async (_r, board, node, scale) => Buffer.from(`png:${board}:${node ?? '*'}:${scale}`),
    exportDir: async () => dir, writeFile: (f, d) => fs.writeFile(f, d),
    mayEdit: async (_card, what) => { asked.push(what); return !strict || answer === 'allow'; },
  };
  const hub = new DesignMcpHub(host);
  const ref = { provider: 'claude' as const, id: () => 'session-1', cwd: path.join(root, 'web') };
  const call = (name: string, args: Record<string, unknown> = {}) => hub.call(ref, name, args);
  const select = (board: string, nodes: string[]) => { selection = { root, board, nodes, at: Date.now() }; };
  return { root, boards, call, select, asked, hub, dir };
}

const design = {
  id: 'app', name: 'App screens',
  variables: { modes: ['Light', 'Dark'], set: { 'surface/raised': { type: 'color', values: { Light: '#ffffff', Dark: '#1c1c1c' } } } },
  nodes: [
    { id: 'button', kind: 'frame', text: 'Button', component: { name: 'Button', description: 'Primary action' }, layout: { mode: 'row', padding: 10 },
      box: { fill: '#2255ff', radius: 8 }, code: { source: 'web/src/ui/Button.tsx', name: 'Button' } },
    { id: 'button-label', parent: 'button', kind: 'text', text: 'Go', font: { color: '#ffffff', weight: 600 } },
    { id: 'login', kind: 'frame', text: 'Login', x: 300, y: 0, mode: 'Dark', layout: { mode: 'column', gap: 12, padding: 24, align: 'stretch' }, box: { fill: '{surface/raised}' } },
    { id: 'title', parent: 'login', kind: 'text', text: 'Sign in', font: { size: 24, weight: 700 } },
    { id: 'hero', parent: 'login', text: 'Hero', source: { projectFile: 'art/hero.png' }, w: 200 },
    { id: 'submit', parent: 'login', kind: 'frame', instanceOf: 'button', text: 'Submit' },
  ],
};

it('lists boards and the selection, and reads the selected layer as React + Tailwind with its files, variables and components', async () => {
  const { call, select } = await setup();
  expect((await call('use_design', design)).isError).toBe(false);
  select('app', ['login']);
  const meta = await call('get_metadata');
  expect(meta.text).toContain('Selected on app: login');
  expect(meta.text).toContain('<frame id="login"');
  expect(meta.text).toContain('<instance id="submit"');
  const ctx = await call('get_design_context');
  expect(ctx.isError).toBe(false);
  expect(ctx.text).toContain('flex flex-col gap-[12px] p-[24px] items-stretch');
  expect(ctx.text).toContain('bg-[var(--surface-raised,#1c1c1c)]');
  expect(ctx.text).toContain('import { Button } from "web/src/ui/Button.tsx";');
  expect(ctx.text).toContain('<Button />');
  expect(ctx.text).toMatch(/const imgHero = ".*\.png";/);
  expect(ctx.text).toContain('--surface-raised: #1c1c1c');
  expect(ctx.text).toContain('>Sign in</p>');
  const vars = JSON.parse((await call('get_variable_defs')).text);
  expect(vars).toMatchObject({ mode: 'Dark', variables: { 'surface/raised': { css: '--surface-raised', value: '#1c1c1c' } } });
  // Naming a board means the whole board, not the selection.
  expect((await call('get_metadata', { board: 'app' })).text).toMatch(/^<board id="app"/);
});

it('answers a screenshot as an image and saves exports, and refuses outside a project', async () => {
  const { call, select, hub, dir } = await setup();
  await call('use_design', design);
  select('app', ['title']);
  const shot = await call('get_screenshot', { scale: 2 });
  expect(shot.images?.[0]).toEqual({ mimeType: 'image/png', data: Buffer.from('png:app:title:2').toString('base64') });
  const saved = JSON.parse((await call('download_assets', { board: 'app', nodes: ['hero', 'login'], format: 'png' })).text);
  expect(saved.login).toBe(path.join(dir, 'app-login@1x.png'));
  const outside = await hub.call({ provider: 'codex', id: () => 't', cwd: '/elsewhere' }, 'get_metadata', {});
  expect(outside).toMatchObject({ isError: true, text: expect.stringContaining('not in a project') });
  expect((await hub.call({ provider: 'codex', id: () => null, cwd: '/x' }, 'get_metadata', {})).text).toContain('still starting');
});

it('links code components, comments, and asks before edits under Strict', async () => {
  const { call } = await setup();
  await call('use_design', design);
  await call('add_code_connect_map', { board: 'app', node: 'title', code: { source: 'web/src/ui/Heading.tsx', name: 'Heading', snippet: '<Heading level={1}>Sign in</Heading>' } });
  expect(JSON.parse((await call('get_code_connect_map', { board: 'app' })).text)).toMatchObject({ title: { name: 'Heading' }, button: { name: 'Button' } });
  expect((await call('get_design_context', { board: 'app', node: 'login' })).text).toContain('<Heading level={1}>Sign in</Heading>');
  const thread = JSON.parse((await call('add_comment', { board: 'app', add: [{ text: 'Is the hero too tall?', node: 'hero' }] })).text);
  expect(thread[0]).toMatchObject({ by: 'agent', node: 'hero', replies: [] });
  expect(JSON.parse((await call('get_comments', { board: 'app', node: 'hero' })).text)).toHaveLength(1);
  const search = JSON.parse((await call('search_design_system', { query: 'primary' })).text);
  expect(search[0]).toMatchObject({ kind: 'component', node: 'button', code: { name: 'Button' } });
  const rules = (await call('create_design_system_rules')).text;
  expect(rules).toContain('Button (button): Primary action → `Button` from `web/src/ui/Button.tsx`; 1 instances');
  expect(rules).toContain('`--surface-raised` (color): Light #ffffff, Dark #1c1c1c');

  const strict = await setup(true, 'deny');
  expect(await strict.call('use_design', design)).toMatchObject({ isError: true, text: 'The owner declined this edit.' });
  expect(strict.asked).toEqual(['edit the design board “app”']);
  expect(await strict.boards.list(strict.root)).toEqual([]);
});

it('draws a Mermaid flowchart and an SVG as layers, and explains a bad batch in one line', async () => {
  const { call, boards, root } = await setup();
  const drawn = await call('generate_diagram', { board: 'flow', name: 'Flow', mermaid: 'flowchart LR\n  A[Start] --> B{Ready?}\n  B -- yes --> C(Ship)\n  B -->|no| A' });
  expect(drawn.isError).toBe(false);
  const flow = await boards.read(root, 'flow');
  expect(flow.nodes.map(n => [n.id, n.text])).toEqual([['d-a', 'Start'], ['d-b', 'Ready?'], ['d-c', 'Ship']]);
  expect(flow.connections).toHaveLength(2);
  expect(flow.nodes.find(n => n.id === 'd-c')!.x).toBeGreaterThan(flow.nodes.find(n => n.id === 'd-b')!.x);
  expect(() => diagramPatch('hello', { x: 0, y: 0 })).toThrow(/No flowchart nodes/);
  const up = await call('upload_assets', { board: 'flow', files: ['art/star.svg', 'art/hero.png'] });
  expect(up.isError).toBe(false);
  const star = (await boards.read(root, 'flow')).nodes.find(n => n.id === 'star')!;
  expect(star).toMatchObject({ kind: 'shape', w: 48, shape: { type: 'vector', viewBox: [0, 0, 24, 24], paths: [{ fill: '#ffcc00' }] } });
  expect(JSON.stringify(star)).not.toContain('script');
  const bad = await call('use_design', { id: 'flow', nodes: [{ id: 'x', kind: 'shape', shape: { type: 'blob' } }] });
  expect(bad.isError).toBe(true);
  expect(bad.text).toMatch(/^nodes\.0\.shape\.type: /);
  expect(DESIGN_TOOLS.map(t => t.name)).toContain('get_design_context');
});
