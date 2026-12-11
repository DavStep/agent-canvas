// The design boards' MCP server (server/design, docs/design-mcp.md), end to end in the built app's
// demo: a session's canvas_design tools reached the way a Codex or ACP session reaches them (the
// stdio command, MCP over the app's socket). The session draws a screen; the board shows on its
// project's zone; the owner's click on a layer is what get_design_context reads; get_screenshot
// comes back as a PNG drawn by the app's hidden page. Screenshots are dev-build evidence.
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import { mkdtemp, mkdir, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SHOTS = process.env.AGENT_CANVAS_E2E_SHOTS || 'e2e/shots';
const SESSION = 'demo-purchases';

const launch = (files: string): Promise<ElectronApplication> => electron.launch({
  ...(process.env.AGENT_CANVAS_E2E_APP ? { executablePath: process.env.AGENT_CANVAS_E2E_APP, args: ['--demo'] } : { args: ['dist-electron/main.js', '--demo'] }),
  env: { ...process.env, AGENT_CANVAS_HIDDEN: '1', AGENT_CANVAS_DEMO_DESIGN: SESSION, AGENT_CANVAS_DEMO_FILES: files } as Record<string, string>,
});

class Tools {
  private buffer = '';
  private seq = 0;
  private readonly waiting = new Map<number, (m: { result?: any; error?: any }) => void>();
  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      for (let at = this.buffer.indexOf('\n'); at !== -1; at = this.buffer.indexOf('\n')) {
        const line = this.buffer.slice(0, at);
        this.buffer = this.buffer.slice(at + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line) as { id: number; result?: any; error?: any };
        this.waiting.get(m.id)?.(m);
        this.waiting.delete(m.id);
      }
    });
  }
  request(method: string, params?: unknown): Promise<{ result?: any; error?: any }> {
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })}\n`);
    });
  }
  async call(name: string, args: Record<string, unknown> = {}) {
    const r = await this.request('tools/call', { name, arguments: args });
    const content = r.result.content as { type: string; text?: string; data?: string; mimeType?: string }[];
    return { text: content[0]!.text!, isError: r.result.isError === true, images: content.filter(c => c.type === 'image') };
  }
  close(): void { this.child.kill('SIGKILL'); }
}

/** A PNG's width and height, from its header. */
const pngSize = (b: Buffer) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });

test('design MCP: a session draws a screen on its project board, reads the owner\'s selection as code, and gets a screenshot the app drew', async () => {
  test.setTimeout(120_000);
  fs.mkdirSync(SHOTS, { recursive: true });
  const base = await mkdtemp(path.join(tmpdir(), 'canvas-design-'));
  const root = path.join(base, 'project');
  await mkdir(path.join(root, 'art'), { recursive: true });
  await copyFile('build/icon.png', path.join(root, 'art', 'logo.png'));
  const app = await launch(root);
  let tools: Tools | null = null;
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
    const file = path.join(userData, 'design-mcp.json');
    await expect.poll(() => fs.existsSync(file), { timeout: 20_000 }).toBe(true);
    const offer = (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, { command: string; args: string[] }>)[SESSION]!;
    tools = new Tools(spawn(offer.command, offer.args, { stdio: ['pipe', 'pipe', 'pipe'] }));
    const init = await tools.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
    expect(init.result.serverInfo.name).toBe('canvas_design');
    const listed = await tools.request('tools/list');
    expect((listed.result.tools as { name: string }[]).map(t => t.name)).toEqual(expect.arrayContaining(['get_design_context', 'get_metadata', 'get_screenshot', 'get_variable_defs', 'use_design']));

    const drawn = await tools.call('use_design', {
      id: 'signin', name: 'Sign in',
      variables: { modes: ['Dark'], set: { surface: { type: 'color', values: { Dark: '#17181c' } } } },
      nodes: [
        { id: 'screen', kind: 'frame', text: 'Sign in', x: 24, y: 40, w: 320, sizing: { w: 'fixed' }, layout: { mode: 'column', gap: 14, padding: 24, align: 'stretch' }, box: { fill: '{surface}', radius: 14 } },
        { id: 'logo', parent: 'screen', text: 'Logo', source: { projectFile: 'art/logo.png' }, w: 40, sizing: { w: 'fixed' } },
        { id: 'title', parent: 'screen', kind: 'text', text: 'Welcome back', font: { size: 24, weight: 700, color: '#f2f3f5' } },
        { id: 'cta', parent: 'screen', kind: 'frame', text: 'Continue', layout: { mode: 'row', padding: 12, justify: 'center' }, box: { fill: '#3b6cff', radius: 10 } },
        { id: 'cta-label', parent: 'cta', kind: 'text', text: 'Continue', font: { size: 15, weight: 600, color: '#ffffff' } },
      ],
    });
    expect(drawn.isError, drawn.text).toBe(false);

    // The board shows on its project's zone, as layers.
    // Every demo zone reads the same stand-in folder, so the board is on each; the session's zone is the one that counts.
    const zone = page.getByRole('region').filter({ has: page.locator(`[data-card-id="${SESSION}"]`) }).filter({ has: page.locator('.mb-tile') }).last();
    const title = zone.locator('.mb-tile [data-mind-node="title"]');
    await expect(title).toBeVisible({ timeout: 15_000 });
    await title.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, 'design-mcp-1-tile.png') });

    // The owner clicks the title on the canvas: that is the session's context now.
    await title.click();
    await expect.poll(async () => (await tools!.call('get_metadata')).text).toContain('Selected on signin: title');
    const code = await tools.call('get_design_context');
    expect(code.text).toContain('>Welcome back</p>');

    // The screen as a PNG, drawn by the app's hidden page at 2x.
    const shot = await tools.call('get_screenshot', { board: 'signin', node: 'screen', scale: 2 });
    expect(shot.isError, shot.text).toBe(false);
    expect(shot.images[0]?.mimeType).toBe('image/png');
    const png = Buffer.from(shot.images[0]!.data!, 'base64');
    expect(pngSize(png).w).toBeGreaterThanOrEqual(640);
    fs.writeFileSync(path.join(SHOTS, 'design-mcp-2-get_screenshot.png'), png);
    expect(errors).toEqual([]);
  } finally {
    tools?.close();
    await app.close().catch(() => {});
    fs.rmSync(base, { recursive: true, force: true });
  }
});
