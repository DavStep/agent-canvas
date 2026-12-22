import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { expect, test } from 'vitest';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';

const fixture = `
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ApprovalCard } from './web/src/chat/ApprovalCard.tsx';
import { PermissionsPicker } from './web/src/safety/PermissionsPicker.tsx';
const task = { from: '/work/Studio', to: '/work/Garden', task: 'Check the scene layout at tablet width. Leave the original files unchanged.' };
function Fixture() {
  const [status, set] = useState('pending');
  return <main className="chat-screen">
    <ApprovalCard item={{kind:'approval', id:'1', title:'Send one task to Garden?', status, alwaysLabel:null,
      detail:'', info:{ kind:'other', projectTask:task }}} tool={null} onAnswer={answer => set(answer === 'allow' ? 'allowed' : 'denied')} />
    <div className="cp-bar"><PermissionsPicker provider="codex" level="turbo" mode="full-access"
      modes={[]} disabled={false} onMode={()=>{}} onSafety={()=>{}} /></div>
  </main>;
}
createRoot(document.querySelector('#root')).render(<Fixture />);
`;

test.skipIf(!testBrowserReady())('explains a one-task decision in Full access and folds the answer into history', async () => {
  const root = path.resolve(import.meta.dirname, '../../..');
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 680 } });
    page.setDefaultTimeout(3000);
    const bundle = await build({ stdin: { contents: fixture, resolveDir: root, loader: 'tsx' },
      bundle: true, write: false, jsx: 'automatic', format: 'esm', define: { 'process.env.NODE_ENV': '"production"' },
      loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'empty' } });
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><body class="app"><div id="root"></div></body>' }));
    await page.goto('http://fixture.test/');
    for (const file of ['theme.css', 'app.css', 'micro/micro.css', 'components/dropdown.css', 'chat/chat.css', 'safety/safety.css', 'widgets/widgets.css']) {
      await page.addStyleTag({ path: path.join(root, 'web/src', file) });
    }
    await page.addStyleTag({ content: 'body{background:var(--panel);color:var(--foreground)}main.chat-screen{display:flex;height:100vh;flex-direction:column;padding:12px;justify-content:space-between}' });
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text });
    const card = page.locator('.t-ask');
    expect(await card.innerText()).toContain('Only you can authorize');
    expect(await card.innerText()).toContain('/work/Garden');
    expect(await card.innerText()).toContain('Leave the original files unchanged.');
    expect(await card.locator('button').count()).toBe(2);
    expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const dir = process.env.PROJECT_APPROVAL_SHOTS;
    if (dir) await page.screenshot({ path: path.join(dir, 'task.png') });
    await page.getByRole('button', { name: 'Allow once' }).click();
    await page.locator('.t-asked.is-allowed').waitFor();
    expect(await page.locator('.t-ask-actions').count()).toBe(0);
    await page.locator('button[aria-label="Permissions"]').click();
    const menu = page.locator('.dropdown-empty');
    expect(await menu.innerText()).toContain('another project always needs your approval');
    expect(await menu.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (dir) await page.screenshot({ path: path.join(dir, 'history.png'), animations: 'disabled' });
  } finally { await browser.close(); }
});
