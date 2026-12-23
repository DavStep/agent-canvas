// Production components, a trusted click in isolated Chromium and a real
// temporary owner store. No app, server, live data or worker is involved.
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { expect, it, onTestFinished } from 'vitest';
import { validate } from '../../../electron/ipc.ts';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import { OwnerChecks } from '../../../server/plans/ownerChecks.ts';
import { session } from '../testSession.ts';
import { reviewFixture } from './reviewFixture.ts';

const src = path.resolve(import.meta.dirname, '..');
const css = ['theme.css', 'app.css', 'chat/chat.css', 'agent/agent.css', 'micro/micro.css', 'plans/plans.css', 'motion.css'];
const render = `
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { OrchestratorCard } from '../components/OrchestratorCard.tsx';
import { WorkerReviews } from './PlanReview.tsx';
import { useChatPlan } from './PlanChecklist.tsx';
import { chatPlan, boardPlanViews, reviewSteps } from './boardPlans.ts';
import { planReviewGesture } from '../../../electron/planReviewGesture.ts';

const clicked = planReviewGesture();
function Fixture({initial}) {
  const [ctx, set] = useState(initial);
  window.canvas = { reviewPlanStep: async request => {
    if (!clicked(request)) throw new Error('No trusted gesture');
    set(await window.persist(request));
  }};
  const open = id => window.opened = id;
  const [orch, worker] = ctx.sessions;
  const checklist = useChatPlan(chatPlan(ctx, 'orch'), open);
  const items = [{kind:'user', text:worker.lastPrompt}, {kind:'assistant', text:worker.lastAnswer, providerTurnId:'turn'}];
  return <main style={{display:'flex', gap:24, padding:24, alignItems:'start', background:'var(--background)', font:'13px var(--font-sans)',color:'var(--foreground)'}}>
    <section className="zone" style={{position:'relative', width:300, padding:16, borderRadius:18, background:'var(--sidebar)'}}>
      <OrchestratorCard cardId="orch" zoneName="Studio" session={orch} registered selected={false} hit="" now={Date.now()}
        onOpen={open} plan={boardPlanViews(ctx,Date.now()).get('orch')} onOpenStep={open} />
    </section>
    <section id="panel" className="is-panel" style={{width:680, flexShrink:0}}>
      <h3 style={{margin:'12px 20px'}}>Orchestrator chat</h3>
      <div className="thread-col">{checklist.history?.node}</div>{checklist.pinned}
      <div style={{margin:'28px 20px 12px'}}><h3>Worker chat</h3>
        <p>{worker.lastAnswer}</p>
        <WorkerReviews steps={reviewSteps(ctx).get('worker') ?? []} items={items} />
      </div>
    </section>
  </main>;
}
window.loadFixture().then(initial => createRoot(document.querySelector('#root')).render(<Fixture initial={initial} />));
`;

async function openFixture({ plan, sessions, receipt } = reviewFixture()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-click-'));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'owner.json');
  let checks = await OwnerChecks.load(file);
  const context = () => ({ sessions, appVersion: '0.9.9', plans: checks.attach([plan]), workerAssignments: [receipt] });
  const bundle = await build({ stdin: { contents: render, loader: 'tsx', resolveDir: import.meta.dirname },
    bundle: true, write: false, format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'empty', '.webp': 'empty', '.woff2': 'empty', '.woff': 'empty' } });
  const exe = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(exe!));
  onTestFinished(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1200, height: 640 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(3500);
  await page.exposeFunction('loadFixture', async () => {
    checks = await OwnerChecks.load(file);
    return context();
  });
  const save = { fail: false, file, calls: 0, wait: Promise.resolve() };
  await page.exposeFunction('persist', async (request: unknown) => {
    save.calls++;
    await save.wait;
    if (save.fail) throw new Error('Cannot write');
    await checks.change(validate.reviewPlanStep(request), context, () => false);
    return context();
  });
  await page.route('http://plans.test/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body class="app"><div id="root"></div></body>' }));
  const show = async () => {
    for (const f of css) await page.addStyleTag({ path: path.join(src, f) });
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0]!.text });
    await page.locator('.orch-plan').waitFor();
  };
  const shot = async (name: string) => {
    if (process.env.REVIEW_SHOTS) await page.locator('main').screenshot({ path: path.join(process.env.REVIEW_SHOTS, name + '.png') });
  };
  const chat = page.locator('.cs-plan');
  const button = chat.locator('button[data-plan-review]');
  const worker = page.locator('.worker-review button');
  await page.goto('http://plans.test/');
  await show();
  return { page, worker, button, chat, show, shot, save, errors };
}

it.skipIf(!testBrowserReady())('reviews only on a trusted click or key, syncs both views, reloads and undoes at narrow width', async () => {
  const { page, worker, button, chat, show, shot, save, errors } = await openFixture();
  const check = async (done: boolean) => {
    await page.locator(done ? '.cs-plan.is-settled' : '.cs-plan.is-needs_you').waitFor();
    if (done) {
      const head = chat.locator('.cs-plan-head');
      expect(await head.getAttribute('aria-expanded')).toBe('false');
      await head.press('Enter');
    }
    const count = done ? '2 of 2 · Done' : '1 of 2';
    expect(await page.locator('.orch-plan-count,.cs-plan-count').allTextContents()).toEqual([count, done ? '2 of 2' : count]);
    expect(await page.locator('.orch-plan .plan-step.is-done,.cs-plan .plan-step.is-done').count()).toBe(done ? 4 : 2);
    expect(await chat.locator('.plan-step-word').allTextContents()).toEqual(done ? ['Checked', 'Done'] : ['Done']);
    expect(await chat.locator('.plan-step-row').first().getAttribute('aria-label')).toContain(done ? 'Checked by you' : 'Needs check');
    for (const action of [button, worker]) {
      expect(await action.getAttribute('aria-label')).toMatch(done ? /^Undo — / : /^Mark as checked — /);
      if (done) expect(await action.getAttribute('title')).toBe('Checked by you · Undo');
      else expect(await action.textContent()).toBe('Mark as checked');
    }
  };
  await chat.locator('.plan-step-row').first().click();
  await check(false);
  await shot('before');
  await button.evaluate(b => (b as HTMLButtonElement).click());
  await chat.getByRole('alert').waitFor();
  expect(await page.evaluate(() => Reflect.get(window, 'opened'))).toBe('worker');
  expect(fs.existsSync(save.file)).toBe(false);
  save.fail = true;
  await button.click();
  await button.filter({ hasText: 'Mark as checked' }).waitFor();
  await chat.getByRole('alert').waitFor();
  await check(false);
  save.fail = false;
  let finishSave!: () => void;
  save.wait = new Promise<void>(resolve => { finishSave = resolve; });
  await button.press('Enter');
  await button.filter({ hasText: 'Saving…' }).waitFor();
  expect(await button.isDisabled()).toBe(true);
  expect(await chat.locator('.cs-plan-count').textContent()).toBe('1 of 2');
  await button.press('Enter');
  expect(save.calls).toBe(2); // one failed write and the single in-flight save
  finishSave();
  await chat.locator('.cs-plan-head[aria-expanded="false"]').waitFor();
  expect(await chat.locator('.cs-plan-head').evaluate(b => b.matches(':focus-visible'))).toBe(true);
  await check(true);
  await shot('after');
  await page.reload();
  await show();
  await check(true);
  await page.locator('#panel').evaluate(e => e.style.width = '340px');
  await worker.click();
  await check(false);
  expect(await page.locator('#panel,#panel .plan-list').evaluateAll(els => els.every(el => el.scrollWidth <= el.clientWidth))).toBe(true);
  await shot('narrow-undo');
  await button.click();
  await check(true);
  await button.click();
  await check(false);
  expect(errors).toEqual([]);
}, 20000);

it.skipIf(!testBrowserReady())('keeps a staged, done and owner-reviewed plan compact through review, reload and undo', async () => {
  const fixture = reviewFixture();
  const { plan, sessions, worker } = fixture;
  plan.title = 'Materials 1.0.0 in the Studio scene editor';
  plan.steps = [
    { id: '1', title: 'Check the package and install Materials in Studio', chat: 'install', linkedAt: 1000 },
    { id: '2', title: 'Connect Materials to native scene tabs, projects and files', chat: 'tabs', linkedAt: 1000 },
    { id: '3', title: 'Verify installed bytes, editing, reopened graphs and baked maps in disposable Studio',
      chat: 'worker', linkedAt: 3000, assignmentId: 'assignment' },
  ];
  worker.lastAnswer = 'Reviewed the disposable Studio project.';
  sessions.push(session({ id: 'install', stateSince: 9000,
    outcome: { kind: 'verified', declared: true, where: { at: 'installed', version: 'v1.0.0' } } }),
    session({ id: 'tabs', stateSince: 10000, outcome: { kind: 'verified', declared: true } }));
  const { page, chat, button, errors, show } = await openFixture(fixture);
  const panel = page.locator('#panel');
  const measure = async () => panel.evaluate(el => {
    const rows = [...el.querySelectorAll('.cs-plan .plan-step')];
    return {
      height: rows.map(row => row.clientHeight),
      titles: rows.map(row => row.querySelector('.plan-step-title')!.clientWidth),
      worker: el.querySelector('.worker-review')!.clientHeight,
      overflow: [...el.querySelectorAll('.plan-list,.plan-step,.worker-review,button')].some(node => node.scrollWidth > node.clientWidth),
    };
  });
  const staged = chat.locator('.plan-step-row').first();
  const stagingDetail = 'Staged v1.0.0 · install pending';
  expect(await staged.getAttribute('aria-label')).toContain(stagingDetail);
  expect(await chat.locator('li').first().getAttribute('title')).toContain(stagingDetail);
  await panel.evaluate(el => el.style.width = '500px');
  await chat.locator('.cs-plan-head').press('Tab');
  const tip = chat.locator('.plan-step-hint:popover-open');
  await tip.waitFor();
  expect(await tip.innerText()).toContain(stagingDetail);
  if (process.env.REVIEW_SHOTS) await panel.screenshot({ path: path.join(process.env.REVIEW_SHOTS, 'detail.png') });
  expect((await tip.boundingBox())!.x).toBe((await staged.boundingBox())!.x);
  await staged.press('Escape');
  expect(await tip.count()).toBe(0);
  await staged.press('Enter');
  expect(await page.evaluate(() => Reflect.get(window, 'opened'))).toBe('install');
  const metrics = [];
  for (const width of [320, 340, 390, 420, 500, 800]) {
    await panel.evaluate((el, w) => el.style.width = w + 'px', width);
    await page.mouse.click(1, 1);
    const capture = async (name: string) => {
      if (process.env.REVIEW_SHOTS) await panel.screenshot({ path: path.join(process.env.REVIEW_SHOTS, name + '-' + width + '.png') });
    };
    expect(await button.boundingBox()).toMatchObject({ width: 104, height: 24 });
    const open = await measure();
    await capture('open');
    await button.click();
    await chat.locator('.plan-step.is-done[data-step-id="3"]').waitFor();
    expect(await chat.locator('.cs-plan-count').textContent()).toBe('2 of 3');
    await page.mouse.click(1, 1);
    const checked = await measure();
    await capture('checked');
    metrics.push({ width, open, checked });
    expect(checked).toEqual(open);
    expect(checked.height).toEqual([24, 24, 24]);
    expect(checked.worker).toBe(24);
    expect(checked.overflow).toBe(false);
    expect(Math.min(...checked.titles)).toBeGreaterThanOrEqual(130);
    expect(await chat.locator('.plan-step-word').allTextContents()).toEqual(['Staged', 'Done', 'Checked']);
    expect(await panel.locator('.worker-review .plan-step-word').textContent()).toBe('Checked');
    expect(await button.boundingBox()).toMatchObject({ width: 24, height: 24 });
    await page.reload();
    await show();
    await panel.evaluate((el, w) => el.style.width = w + 'px', width);
    expect(await measure()).toEqual(checked);
    expect(await chat.locator('.cs-plan-count').textContent()).toBe('2 of 3');
    const reviewed = chat.locator('.plan-step-row').last();
    await chat.locator('.plan-step-row').nth(1).press('Tab');
    await tip.waitFor();
    expect(await tip.innerText()).toContain(plan.steps[2]!.title);
    expect(await tip.innerText()).toContain('Checked by you');
    const rect = (await tip.boundingBox())!;
    expect(rect.x).toBe((await reviewed.boundingBox())!.x);
    expect(rect.x + rect.width).toBeLessThanOrEqual((await panel.boundingBox())!.x + width);
    await reviewed.press('Enter');
    expect(await page.evaluate(() => Reflect.get(window, 'opened'))).toBe('worker');
    await reviewed.press('Tab');
    expect(await button.evaluate(b => b.matches(':focus-visible'))).toBe(true);
    if (width === 500) await capture('focus');
    await button.press('Space');
    await chat.locator('.plan-step.is-needs_you').waitFor();
    expect(await button.evaluate(b => b.matches(':focus-visible'))).toBe(true);
    expect(await measure()).toEqual(open);
    expect(await chat.locator('.cs-plan-count').textContent()).toBe('1 of 3');
  }
  if (process.env.REVIEW_SHOTS) fs.writeFileSync(path.join(process.env.REVIEW_SHOTS, 'metrics.json'), JSON.stringify(metrics, null, 2));
  expect(errors).toEqual([]);
}, 20000);
