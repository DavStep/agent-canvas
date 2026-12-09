// A finished turn's file changes are part of its work: they sit inside its folded Process, so the
// resting thread ends on the answer. A request for the diff unfolds the Process to show them.
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { expect, test } from 'vitest';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import type { ChatItem } from '../../../shared/chat.ts';

const fixture = `
import { createRoot } from 'react-dom/client';
import { ChatArtifacts } from './web/src/artifacts/ArtifactStrip.tsx';
import { openArtifacts } from './web/src/artifacts/store.ts';
import { Thread } from './web/src/chat/Thread.tsx';
window.openDiff = () => openArtifacts('fixture', 'diff');
createRoot(document.querySelector('#root')).render(<ChatArtifacts sessionId="fixture" sessionName="Worker" items={window.items} cwd="/">
  <Thread sessionId="fixture" items={window.items} provider="claude" now={20_000} resting onAnswerApproval={async () => {}} pickedTool={null} creatureState="idle" />
</ChatArtifacts>);
`;
const root = path.resolve(import.meta.dirname, '../../..');
const shots = process.env.FILE_CHANGES_SHOTS;
const items: ChatItem[] = [
  { kind: 'user', id: 'u1', at: 0, text: 'Update the app', images: [] },
  { kind: 'assistant', id: 'a1', at: 1000, text: 'Editing the config.', streaming: false },
  { kind: 'tool', id: 't1', at: 2000, tool: 'edit', name: 'Edit', target: 'a.ts', status: 'done', output: '', exitCode: 0, diffs: [] },
  { kind: 'assistant', id: 'a2', at: 20_000, text: 'Updated the app.', streaming: false },
] as ChatItem[];

test.skipIf(!testBrowserReady())('file changes sit inside the folded Process and a diff request unfolds it', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 520, height: 720 } });
    page.setDefaultTimeout(3000);
    const bundle = await build({ stdin: { contents: fixture, resolveDir: root, loader: 'tsx' },
      bundle: true, write: false, jsx: 'automatic', format: 'esm', define: { 'process.env.NODE_ENV': '"production"' },
      loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'empty' } });
    await page.route('http://files.test/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body class="app"><div id="root"></div></body>' }));
    await page.goto('http://files.test/');
    await page.evaluate(list => {
      const w = window as any;
      w.items = list;
      const files = [{ path: 'a.ts', added: 1, removed: 0, edits: 1, unified: '@@ -0,0 +1 @@\n+a\n' }];
      w.canvasArtifacts = { onCounts: (cb: any) => { cb({ fixture: { files: 1, rev: 1 } }); return () => {}; },
        get: async () => ({ v: 1, sessionId: 'fixture', name: 'Worker', files, comments: [], walkthrough: null, media: [] }) };
    }, items);
    for (const file of ['theme.css', 'app.css', 'chat/chat.css', 'artifacts/artifacts.css']) await page.addStyleTag({ path: path.join(root, 'web/src', file) });
    await page.addStyleTag({ content: 'body{background:var(--panel);color:var(--foreground)}.thread-col{padding:12px}' });
    const snap = async (name: string) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text });

    const toggle = page.locator('.t-process-toggle');
    const changes = page.locator('.inline-changes');
    await toggle.waitFor();
    expect(await toggle.getAttribute('aria-expanded')).toBe('false');
    expect(await changes.count()).toBe(0);
    expect(await page.locator('.t-done, .thread-col > *').last().textContent()).not.toContain('file changed');
    await snap('1-folded');

    await toggle.click();
    await page.locator('.t-process-body .inline-changes summary').getByText('1 file changed', { exact: true }).waitFor();
    expect(await changes.count()).toBe(1);
    await snap('2-process-open');

    await toggle.click();
    await expect.poll(() => changes.count()).toBe(0);

    await page.evaluate(() => (window as any).openDiff());
    await page.locator('.t-process-body .inline-changes[open]').waitFor();
    expect(await toggle.getAttribute('aria-expanded')).toBe('true');
  } finally { await browser.close(); }
});
