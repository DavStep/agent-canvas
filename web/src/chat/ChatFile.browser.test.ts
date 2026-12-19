// The real dock and subscription lifecycle, trusted preload click check, and main's
// file handler. Only the provider, native sheet and external apps are substituted.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { expect, it } from 'vitest';
import { sessionKey } from '../../../server/artifacts/store.ts';
import { chatFile } from '../../../electron/chatFiles.ts';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import { codexItem } from '../../../server/engines/codex/map.ts';
import type { ChatItem, ChatState } from '../../../shared/chat.ts';
import { formatSize } from '../../../shared/files.ts';

const root = path.resolve(import.meta.dirname, '../../..');
const fixture = `
import { createRoot } from 'react-dom/client';
import { ChatScreen } from './web/src/chat/ChatScreen.tsx';
import { chatFileGesture } from './electron/chatFileGesture.ts';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/geist-mono/400.css';
const clicked = chatFileGesture();
window.canvas.chatFile = (...args) => args[3] === 'info' || clicked(...args)
  ? window.act(...args) : Promise.reject(new Error('Owner click required'));
const app = createRoot(document.querySelector('#root'));
window.show = (mode = 'panel') => app.render(<ChatScreen sessionId={window.id} sessions={[]} mode={mode}
  layout={{zones: [], assignments: {}}} now={5000} panelWidth={380} accounts={null} banners={{codex:null,claude:null}}
  onBack={() => app.render(null)} onMode={window.show} />);
window.show();
`;

it.skipIf(!testBrowserReady())('downloads a dashboard ZIP from reopened chat and a new artifact from a live reply', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-delivery-'));
  try {
    const dashboard = 'agent-canvas-dashboard.zip';
    const zip = path.join(dir, dashboard);
    await fs.writeFile(zip, Buffer.from('UEsDBBQAAAAAACZlj11bfWXeCQAAAAkAAAAIAAAAU0tJTEwubWREYXNoYm9hcmRQSwECFAMUAAAAAAAmZY9dW31l3gkAAAAJAAAACAAAAAAAAAAAAAAAgAEAAAAAU0tJTEwubWRQSwUGAAAAAAEAAQA2AAAALwAAAAAA', 'base64'));
    await fs.writeFile(path.join(dir, 'dashboard.html'), 'Dashboard');
    await fs.writeFile(path.join(dir, 'SKILL.md'), 'Instructions');
    const { session, id, text } = process.env.CHAT_FILE_REPLY
      ? JSON.parse(await fs.readFile(process.env.CHAT_FILE_REPLY, 'utf8')) as { session: string; id: string; text: string }
      : { session: 'codex:example', id: 'reply', text: [
        `- [Download complete skill ZIP](<${zip}>)`,
        `- [Open interactive dashboard example](<${dir}/dashboard.html>)`,
        `- [Read SKILL.md](<${dir}/SKILL.md>)`,
      ].join('\n') };
    const original = text.match(/\[Download complete skill ZIP\]\(<([^>]+)>\)/)![1]!;
    const bytes = await fs.readFile(original);
    const state: ChatState = { sessionId: session, provider: 'codex', owner: 'here', title: 'Dashboard skill', cwd: '/project',
      items: [codexItem({ type: 'agentMessage', id, text, phase: 'final_answer', moderation: null, memoryCitation: null,
        delivery: null, questions: null }, 1000, 'fallback')!], hasOlder: false, turn: 'idle', model: null, models: [], mode: 'default', modes: [], banner: null };
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    page.setDefaultTimeout(4000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const bundle = await build({ stdin: { contents: fixture, resolveDir: root, loader: 'tsx' }, outdir: 'out',
      bundle: true, write: false, jsx: 'automatic', format: 'esm', define: { 'process.env.NODE_ENV': '"production"' },
      loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'empty' } });
    await page.route('http://files.test/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body><div id="root"></div></body>' }));
    await page.goto('http://files.test/');
    const actions: string[] = [];
    const dest = path.join(dir, 'saved.zip');
    let chosen: string | null = dest;
    let opens = 0;
    const host = { downloads: dir, artifacts: path.join(dir, '.agent-canvas', 'artifacts'), state: (s: string) => s === session ? state : null,
      choose: async () => { actions.push('save'); return chosen; },
      open: async () => { actions.push('open'); return ''; }, reveal: () => { actions.push('reveal'); } };
    await page.exposeFunction('act', (...args: [string, string, string, string]) => chatFile(host, ...args));
    await page.exposeFunction('historyState', () => { opens++; return state; });
    await page.evaluate(sessionId => {
      const w = window as any;
      w.id = sessionId;
      w.canvas = { revealFile: async (file: string) => { w.revealed = file; }, openChat: w.historyState, closeChat() {}, onChat: (_: string, cb: unknown) => { w.push = cb; return () => {}; },
        canOpenInEditor: async () => false, onPreviewZoom: () => () => {}, onAccountsChanged: () => () => {} };
    }, session);
    for (const file of ['theme.css', 'app.css', 'chat/chat.css', 'components/boardShell.css', 'sidePanel.css', 'micro/micro.css', 'safety/safety.css']) {
      await page.addStyleTag({ path: path.join(root, 'web/src', file) });
    }
    await page.addStyleTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.css'))!.text });
    await page.addStyleTag({ content: '#root{display:flex;--panel-w:380px;--panel-spare:400px}' });
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles.find(f => f.path.endsWith('.js'))!.text });
    const rows = page.locator('.chat-file');
    const download = page.getByRole('button', { name: 'Download ' + dashboard });
    const snap = async (name: string) => {
      if (!process.env.CHAT_FILE_SHOTS) return;
      const area = page.locator(name === 'dashboard-history' ? '.md-file-list' : '.t-reply .md').last();
      await area.scrollIntoViewIfNeeded();
      const box = (await area.boundingBox())!;
      const clip = { x: box.x - 14, y: box.y - 6, width: box.width + 28, height: box.height + 12 };
      await page.screenshot({ path: path.join(process.env.CHAT_FILE_SHOTS, name + '.png'), clip });
    };
    await expect.poll(() => rows.count()).toBe(3);
    await page.getByRole('button', { name: 'Close chat' }).click();
    await expect.poll(() => rows.count()).toBe(0);
    await page.evaluate(() => (window as any).show());
    await page.getByText(formatSize(bytes.length), { exact: true }).first().waitFor();
    expect(opens).toBe(2);
    await expect.poll(() => rows.locator('.chat-file-save:enabled').count()).toBe(3);
    expect(await rows.evaluateAll(list => list.every(el => el.scrollWidth <= el.clientWidth))).toBe(true);
    expect(actions).toEqual([]);
    await snap('dashboard-history');
    await download.evaluate(el => (el as HTMLElement).click());
    await page.getByText('Couldn’t access file').waitFor();
    expect(actions).toEqual([]);
    await download.click();
    await page.getByText('Saved', { exact: true }).waitFor();
    expect((await fs.readFile(dest)).equals(bytes)).toBe(true);
    expect((await fs.readFile(original)).equals(bytes)).toBe(true);
    await page.getByRole('button', { name: 'Open dashboard.html' }).click();
    await page.getByRole('button', { name: 'Reveal SKILL.md' }).click();
    await expect.poll(() => actions).toEqual(['save', 'open', 'reveal']);

    const source = path.join(host.artifacts, sessionKey(session), 'Quarterly results (final).csv');
    await fs.mkdir(path.dirname(source), { recursive: true });
    await fs.writeFile(source, 'Name,Count\nA,10');
    const reply = { kind: 'assistant', id: 'new', text: `Here are the results.\n\n[Download spreadsheet](<${source}>)\n\n[Docs](https://example.com) · [code](/project/main.ts:12)`, at: 3000, streaming: false } as const;
    const push = (streaming: boolean) => page.evaluate(item => (window as any).push({ op: 'upsert', item }), { ...reply, streaming });
    await push(true);
    expect(await rows.count()).toBe(3);
    state.items.push(reply);
    await push(false);
    const fresh = page.getByRole('button', { name: 'Download Quarterly results (final).csv' });
    await expect.poll(() => fresh.isEnabled()).toBe(true);
    expect(await rows.count()).toBe(4);
    expect(await page.getByRole('link', { name: 'Docs' }).getAttribute('href')).toBe('https://example.com');
    await page.getByRole('button', { name: 'code', exact: true }).click();
    expect(await page.evaluate(() => (window as any).revealed)).toBe('/project/main.ts');
    chosen = null;
    await fresh.press('Enter');
    await expect.poll(() => actions.length).toBe(4);
    await expect.poll(() => fresh.isEnabled()).toBe(true);
    chosen = path.join(dir, 'result.csv');
    await fresh.press('Space');
    await rows.last().getByText('Saved').waitFor();
    expect(await fs.readFile(chosen, 'utf8')).toBe(await fs.readFile(source, 'utf8'));
    await snap('new-file');
    await fs.unlink(source);
    await fresh.click();
    await rows.last().getByText('File unavailable').waitFor();
    expect(await fresh.isDisabled()).toBe(true);
    await snap('file-unavailable');

    const report = path.join(host.artifacts, 'inbox', 'verification', 'report.md');
    await fs.mkdir(path.dirname(report), { recursive: true });
    await fs.writeFile(report, 'x'.repeat(9749));
    const add = async (item: ChatItem) => {
      state.items.push(item);
      await page.evaluate(item => (window as any).push({ op: 'upsert', item }), item);
    };
    const send = (id: string, text: string) => add({ kind: 'user', id, text, at: 4000, images: [] });
    const answer = (id: string, text: string) => add({ kind: 'assistant', id, text, at: 4500, streaming: false });
    const card = page.getByRole('button', { name: 'Download report.md' });
    const ref = `[Full private verification report](<${report}>)`;
    await send('brief', '<!-- agent-canvas:brief {"from":"orchestrator"} -->\nCheck the release. Save report.md in evidence and link it.');
    await answer('routine', `All checks passed.\n\n${ref}`);
    await page.getByRole('button', { name: 'Full private verification report' }).click();
    expect(await page.evaluate(() => (window as any).revealed)).toBe(report);
    expect(await card.count()).toBe(0);
    await snap('routine');
    await send('owner', 'Please send me report.md');
    await answer('requested', `The report is ready.\n\n[report.md](<${report}>)\n\nSee [the report](<${report}>) for details.`);
    await expect.poll(() => card.isEnabled()).toBe(true);
    expect(await card.count()).toBe(1);
    chosen = path.join(dir, 'saved report.md');
    await card.click();
    await rows.last().getByText('Saved').waitFor();
    expect(await fs.readFile(chosen, 'utf8')).toBe(await fs.readFile(report, 'utf8'));
    await send('followup', 'Did anything change?');
    await add({ kind: 'notice', level: 'info', worker: 'codex:worker', id: 'result', text: `Worker result · finished\n${ref}`, at: 4550 });
    await answer('later', `No changes. See [previous checks](<${report}>).`);
    const verify = async () => {
      await page.getByRole('button', { name: 'previous checks' }).waitFor();
      expect(await card.count()).toBe(1);
      const note = await page.locator('.t-notice').filter({ hasText: 'Worker result' }).textContent();
      expect(note).toContain('Full private verification report');
      expect(note).not.toContain(report);
      expect(await page.locator('.t-reply').filter({ has: card }).textContent()).toContain('The report is ready.');
      await page.getByRole('button', { name: 'Full private verification report' }).waitFor();
    };
    await verify();
    await page.getByRole('button', { name: 'Close chat' }).click();
    await card.waitFor({ state: 'detached' });
    await page.evaluate(() => (window as any).show());
    await verify();
    await expect.poll(() => card.isEnabled()).toBe(true);
    await card.scrollIntoViewIfNeeded();
    if (process.env.CHAT_FILE_SHOTS) await page.locator('.chat-screen').screenshot({ path: path.join(process.env.CHAT_FILE_SHOTS, 'reopened.png') });
    await send('explicit', 'Share the results');
    await answer('download', `[Download report](<${report}>)\n\nSuggestion: Keep this copy.\n\n[Download report](<${report}>)`);
    await expect.poll(() => card.count()).toBe(2);
    await page.getByRole('button', { name: 'Full screen' }).click();
    await page.locator('.chat-screen.is-full .chat-file').first().waitFor();
    expect(await rows.count()).toBe(6);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}, 20000);
