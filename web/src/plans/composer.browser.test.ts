// Production chat panel, isolated transcript and snapshots. No Electron or live chat.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { expect, it, onTestFinished } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import { planView, type PlanView } from '../../../shared/plans.ts';
import { reviewFixture } from './reviewFixture.ts';
import { previewContext, previewPlans } from './previewData.ts';

const src = path.resolve(import.meta.dirname, '..');
const fixture = `
import { createRoot } from 'react-dom/client';
import { ChatScreen } from '../chat/ChatScreen.tsx';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/geist-mono/400.css';

const app = createRoot(document.querySelector('#root'));
Object.assign(window.canvas, {
  openChat: async sessionId => ({ sessionId, provider: 'codex', owner: 'here', title: 'Board changes', cwd: '/project',
    items: window.items, hasOlder: false, turn: 'idle', model: null, models: [], mode: 'default', modes: [], banner: null }),
  reviewPlanStep: async request => window.show(await window.review(request)),
  closeChat() {}, onChat: (id, push) => { window.push = push; return () => {}; },
  canOpenInEditor: async () => false, onPreviewZoom: () => () => {}, onAccountsChanged: () => () => {},
});
window.show = plan => app.render(<ChatScreen sessionId={plan.owner} sessions={[]} mode="panel" plan={plan}
  layout={{zones: [], assignments: {}}} now={Date.now()} panelWidth={420} accounts={null} banners={{codex:null,claude:null}}
  onBack={() => app.render(null)} onOpen={id => window.opened = id} />);
window.show(window.initial);
`;

function sample(round: number) {
  const plan = previewPlans(round)[2]!;
  plan.steps.splice(4, 0, { id: 'a', title: 'Review changes', set: 'done' });
  plan.steps.push({ id: 'b', title: 'Check layout', set: 'done' });
  return planView(plan, previewContext(round));
}

it.skipIf(!testBrowserReady())('moves an expanded 6/7 plan into the conversation on activation and keeps new work pinned', async () => {
  const replay = process.env.PLAN_REPLAY && JSON.parse(readFileSync(process.env.PLAN_REPLAY, 'utf8'));
  const waiting: PlanView = replay ? replay.waiting.chat : sample(0);
  const done: PlanView = replay ? replay.confirmed.chat : sample(1);
  const at = done.settledAt!;
  const shots = process.env.PLAN_HISTORY_SHOTS;
  const bundle = await build({ stdin: { contents: fixture, resolveDir: import.meta.dirname, loader: 'tsx' }, outdir: 'out',
    bundle: true, write: false, jsx: 'automatic', format: 'esm', define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'empty' } });
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  onTestFinished(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(3000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://history.test/**', route => route.fulfill({ contentType: 'text/html',
    body: '<!doctype html><body><div id="root"></div></body>' }));
  const items = [
    { id: 'first', kind: 'user', at: at - 30000, text: 'Review the board changes and confirm the running build.', images: [] },
    { id: 'reply', kind: 'assistant', at: at - 20000, text: 'The update is ready. I’ll check the running build after the app reopens.', streaming: false },
  ];
  const load = async (initial: PlanView, transcript = items) => {
    await page.goto('http://history.test/');
    await page.evaluate(data => { Object.assign(window, data, { canvas: {} }); }, { initial, items: transcript });
    for (const file of ['theme.css', 'app.css', 'chat/chat.css', 'components/boardShell.css', 'sidePanel.css', 'micro/micro.css', 'safety/safety.css', 'plans/plans.css', 'motion.css'])
      await page.addStyleTag({ path: path.join(src, file) });
    await page.addStyleTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.css'))!.text });
    await page.addStyleTag({ content: '#root{display:flex;--panel-w:420px;--panel-spare:400px}' });
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles.find(f => f.path.endsWith('.js'))!.text });
    await page.locator('.cp-field').waitFor();
  };
  const show = (plan: PlanView) => page.evaluate(p => (window as any).show(p), plan);
  const shot = async (name: string) => {
    if (shots) await page.locator('.chat-screen').screenshot({ path: path.join(shots, name + '.png') });
  };
  const pinned = page.locator('.desk > .cs-plan');
  const entry = page.locator('.thread .cs-plan');
  const head = entry.locator('.cs-plan-head');
  const draft = page.locator('.cp-field');
  await load(waiting);
  expect(await pinned.locator('.cs-plan-count').textContent()).toBe('6 of 7');
  await pinned.locator('.cs-plan-head').click();
  await pinned.locator('.cs-plan-head').click();
  await shot('waiting');
  await draft.fill('Keep this draft');
  const position = await draft.boundingBox();
  await show(done);
  await head.waitFor();
  expect(await pinned.count()).toBe(0);
  expect(await head.getAttribute('aria-expanded')).toBe('false');
  expect(await draft.boundingBox()).toEqual(position);
  expect(await draft.inputValue()).toBe('Keep this draft');
  expect(await draft.evaluate(el => el.matches(':focus'))).toBe(true);
  expect(await entry.locator('.cs-plan-count').textContent()).toBe('7 of 7');
  await shot('finished');
  await head.press('Enter');
  expect(await entry.locator('.plan-step').count()).toBe(7);
  expect(await entry.locator('.plan-step-word').nth(5).textContent()).toMatch(/^Installed v/);
  await shot('details');
  const later = { kind: 'user', id: 'later', text: 'What changed?', at: at + 10000, images: [] };
  await page.evaluate(item => (window as any).push({ op: 'upsert', item }), later);
  await page.locator('[data-message-id="later"]').waitFor();
  expect(await entry.evaluate(el => !!(el.compareDocumentPosition(document.querySelector('[data-message-id="later"]')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await entry.locator('.plan-step-row').nth(5).click();
  expect(await page.evaluate(() => Reflect.get(window, 'opened'))).toBe(done.steps[5]!.chat);
  await load(done, [...items, later]);
  expect(await head.getAttribute('aria-expanded')).toBe('false');
  expect(await pinned.count()).toBe(0);
  await shot('reopened');

  await show(waiting);
  const row = pinned.locator('button.plan-step-row').last();
  await row.hover();
  await page.mouse.down();
  await show(done);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await row.count()).toBe(1);
  await page.mouse.up();
  await head.waitFor();
  expect(await page.evaluate(() => Reflect.get(window, 'opened'))).toBe(waiting.steps.filter(s => s.chat).at(-1)!.chat);
  for (const status of ['pending', 'failed', 'blocked', 'needs_you', 'active'] as const) {
    await show({ ...waiting, status });
    await page.locator('.desk > .cs-plan.is-' + status).waitFor();
    expect(await entry.count()).toBe(0);
  }
  await pinned.locator('.cs-plan-head').click();
  await show({ ...waiting, createdAt: at + 1 });
  await pinned.locator('.plan-list').waitFor();
  await show({ ...done, status: 'skipped' });
  await page.locator('.thread .cs-plan.is-skipped').waitFor();
  expect(await pinned.count()).toBe(0);
  // A late receipt should not pull a reader back down to the newest turn.
  const long = Array.from({ length: 12 }, (_, i) => items.map(item => ({
    ...item, id: item.id + i, at: item.at - (12 - i) * 60000,
  }))).flat();
  await load(waiting, long);
  const thread = page.locator('.thread');
  await thread.evaluate(el => { el.scrollTop = 300; el.dispatchEvent(new Event('scroll')); });
  // Offscreen replies use content-visibility and approximate heights. Let
  // Chromium resolve the visible ones and compare the actual reading position.
  const positionOfMessage = () => thread.evaluate(async el => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { top, bottom } = el.getBoundingClientRect();
    const message = [...el.querySelectorAll<HTMLElement>('[data-message-id]')].find(node => {
      const y = node.getBoundingClientRect().top;
      return y >= top && y < bottom;
    });
    return { id: message?.dataset.messageId, y: message?.getBoundingClientRect().top };
  });
  await page.waitForFunction(() => [...document.querySelectorAll('.thread .t-reply')].slice(0, 3)
    .every(reply => reply.checkVisibility({ contentVisibilityAuto: true })));
  const anchor = await positionOfMessage();
  expect(anchor.id).toBeDefined();
  await show(done);
  await head.waitFor();
  expect(await positionOfMessage()).toEqual(anchor);
  // A manual check is reversible from the history entry after reload.
  const { plan, receipt, sessions } = reviewFixture();
  const ctx = { sessions, workerAssignments: [receipt], plans: [plan] };
  const review = planView(plan, ctx);
  const action = review.steps[0]!.review!;
  const checked = planView({ ...plan, ownerChecks: [{ ...action, at }] }, ctx);
  const calls: boolean[] = [];
  await page.exposeFunction('review', (request: typeof action) => {
    calls.push(request.undo);
    return request.undo ? review : checked;
  });
  await load(review);
  await pinned.locator('.plan-accept').press('Enter');
  await head.waitFor();
  expect(await pinned.count()).toBe(0);
  expect(await head.evaluate(el => el.matches(':focus-visible'))).toBe(true);
  await load(checked);
  await head.press('Enter');
  await shot('undo');
  await entry.locator('.plan-undo').press('Space');
  await pinned.locator('.plan-accept').waitFor();
  expect(await entry.count()).toBe(0);
  expect(calls).toEqual([false, true]);
  expect(errors).toEqual([]);
}, 20000);
