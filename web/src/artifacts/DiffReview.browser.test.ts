// Exercises the inline file review and on-disk drafts in plain Chromium. The delivery recorder
// stands in for the provider so an unexpected early send fails the test.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { expect, test } from 'vitest';
import { ArtifactStore } from '../../../server/artifacts/store.ts';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import type { CommentRequest, ReviewSelection } from '../../../shared/artifacts.ts';

const root = path.resolve(import.meta.dirname, '../../..');
const fixture = `
import { createRoot } from 'react-dom/client';
import { ChatArtifacts } from './web/src/artifacts/ArtifactStrip.tsx';
import { FileChanges } from './web/src/artifacts/InlineEvidence.tsx';
createRoot(document.body).render(<ChatArtifacts sessionId="test" sessionName="Worker" items={[]} cwd="/"><FileChanges /></ChatArtifacts>);
`;

test.skipIf(!testBrowserReady())('reviews two files together, including an edited draft, after reopening inline file changes', async () => {
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-diff-review-'));
  const store = new ArtifactStore({ root: folder });
  const sends: string[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 700 } });
    page.setDefaultTimeout(3000);
    const bundle = await build({ stdin: { contents: fixture, loader: 'tsx', resolveDir: root }, bundle: true,
      write: false, jsx: 'automatic', format: 'esm', define: { 'process.env.NODE_ENV': '"production"' },
      loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'empty' } });
    const files = ['a.ts', 'b.ts'].map(name => ({
      path: name, added: 1, removed: 0, edits: 1, unified: '@@ -0,0 +1 @@\n+' + name + '\n',
    }));
    await page.exposeFunction('getArtifacts', async (id: string) => ({ ...await store.get(id), files }));
    await page.exposeFunction('addComment', async (req: CommentRequest) => {
      if (!req.draft) sends.push(req.text);
      const { thread } = await store.addComment(req.sessionId, req.text, { anchor: req.anchor!, draft: req.draft });
      return { thread, comments: await store.comments(req.sessionId), note: '' };
    });
    await page.exposeFunction('editDraft', (id: string, thread: string, text: string | null) => store.editReviewDraft(id, thread, text));
    await page.exposeFunction('submitReview', (id: string, entries: ReviewSelection[]) => store.sendReview(id, entries, async prompt => {
      sends.push(prompt);
      return { delivery: { state: 'sent' }, note: 'Sent' };
    }));
    async function open() {
      await page.goto('about:blank');
      for (const file of ['theme.css', 'artifacts/artifacts.css']) await page.addStyleTag({ path: path.join(root, 'web/src', file) });
      await page.addScriptTag({ content: `window.canvasArtifacts = { onCounts: cb => { cb({test: {files:2,rev:1}}); return () => {}; }, get: window.getArtifacts, comment: window.addComment,
  editReviewDraft: window.editDraft, sendReview: window.submitReview };` });
      await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text });
      await page.getByText('2 files changed', { exact: true }).click();
    }
    await open();
    const a = page.locator('[data-file="a.ts"]');
    const b = page.locator('[data-file="b.ts"]');
    await a.getByRole('button', { name: 'Comment on line 1' }).click();
    await a.getByRole('textbox').fill('Check the default');
    await a.getByRole('button', { name: 'Add to review' }).click();
    await page.getByRole('button', { name: 'Send review (1)' }).waitFor();
    await b.getByRole('button', { name: 'Comment on line 1' }).press('Enter');
    await b.getByRole('textbox').fill('Cover the empty case');
    await b.getByRole('textbox').press('Enter');
    await page.getByRole('button', { name: 'Send review (2)' }).waitFor();
    await open();
    await a.getByRole('button', { name: 'Edit' }).click();
    await a.getByRole('textbox').fill('Keep the existing default');
    const submit = page.getByRole('button', { name: 'Send review (2)' });
    await submit.click();
    await page.getByRole('alert').filter({ hasText: 'Save or cancel' }).waitFor();
    await a.getByRole('button', { name: 'Save draft' }).click();
    await a.getByText('Keep the existing default', { exact: true }).waitFor();
    expect(sends).toEqual([]);
    expect(await submit.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
    await submit.click();
    await page.getByTestId('comment-delivery').nth(1).waitFor();
    expect(await page.getByTestId('comment-delivery').allTextContents()).toEqual(['Sent', 'Sent']);
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatch(/a\.ts[\s\S]*Keep the existing default[\s\S]*b\.ts[\s\S]*Cover the empty case/);
    expect(sends[0]).not.toContain('Check the default');
  } finally {
    await browser.close();
    await store.flush();
    await fs.rm(folder, { recursive: true, force: true });
  }
});
