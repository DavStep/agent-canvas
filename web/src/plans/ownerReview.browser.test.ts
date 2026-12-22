// Production components, a trusted click in isolated Chromium and a real
// temporary owner store. No app, server, live data or worker is involved.
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { expect, it } from 'vitest';
import { validate } from '../../../electron/ipc.ts';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import { OwnerChecks } from '../../../server/plans/ownerChecks.ts';
import { reviewFixture } from './reviewFixture.ts';

const src = path.resolve(import.meta.dirname, '..');
const css = ['theme.css', 'app.css', 'chat/chat.css', 'agent/agent.css', 'micro/micro.css', 'plans/plans.css', 'motion.css'];
const render = `
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { OrchestratorCard } from '../components/OrchestratorCard.tsx';
import { WorkerReviews } from './PlanReview.tsx';
import { ChatPlan } from './PlanChecklist.tsx';
import { chatPlan, boardPlanViews, reviewSteps } from './boardPlans.ts';
import { planReviewGesture } from '../../../electron/planReviewGesture.ts';

const clicked = planReviewGesture();
function Fixture({initial}) {
  const [ctx, set] = useState(initial);
  window.canvas = { reviewPlanStep: async request => {
    if (!clicked(request)) throw new Error('No trusted gesture');
    set(await window.persist(request));
  }};
  const open = () => window.opened = true;
  const [orch, worker] = ctx.sessions;
  const items = [{kind:'user', text:worker.lastPrompt}, {kind:'assistant', text:worker.lastAnswer, providerTurnId:'turn'}];
  return <main style={{display:'flex', gap:24, padding:24, alignItems:'start', background:'var(--background)', font:'13px var(--font-sans)',color:'var(--foreground)'}}>
    <section className="zone" style={{position:'relative', width:300, padding:16, borderRadius:18, background:'var(--sidebar)'}}>
      <OrchestratorCard cardId="orch" zoneName="Studio" session={orch} registered selected={false} hit="" now={Date.now()}
        onOpen={open} plan={boardPlanViews(ctx,Date.now()).get('orch')} onOpenStep={open} />
    </section>
    <section id="panel" style={{width:680}}>
      <h3 style={{margin:'12px 32px'}}>Orchestrator chat</h3>
      <ChatPlan plan={chatPlan(ctx,'orch')} onOpen={open} />
      <div style={{margin:'28px 32px 12px'}}><h3>Worker chat</h3>
        <p>{worker.lastAnswer}</p>
        <WorkerReviews steps={reviewSteps(ctx).get('worker') ?? []} items={items} />
      </div>
    </section>
  </main>;
}
window.loadFixture().then(initial => createRoot(document.querySelector('#root')).render(<Fixture initial={initial} />));
`;

it.skipIf(!testBrowserReady())('reviews only on a trusted click or key, syncs both views, reloads and undoes at narrow width', async ({ onTestFinished }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-click-'));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'owner.json');
  const { plan, sessions, receipt } = reviewFixture();
  let checks = await OwnerChecks.load(file);
  const context = () => ({ sessions, plans: checks.attach([plan]), workerAssignments: [receipt] });
  const bundle = await build({ stdin: { contents: render, loader: 'tsx', resolveDir: import.meta.dirname },
    bundle: true, write: false, format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'empty', '.webp': 'empty', '.woff2': 'empty', '.woff': 'empty' } });
  const exe = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(exe!));
  onTestFinished(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1052, height: 400 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(3500);
  await page.exposeFunction('loadFixture', async () => {
    checks = await OwnerChecks.load(file);
    return context();
  });
  let failSave = false;
  await page.exposeFunction('persist', async (request: unknown) => {
    if (failSave) throw new Error('Cannot write');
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
  const check = async (done: boolean) => {
    await page.locator(done ? '.cs-plan.is-settled' : '.cs-plan.is-needs_you').waitFor();
    const count = done ? '2 of 2 · Done' : '1 of 2';
    expect(await page.locator('.orch-plan-count,.cs-plan-count').allTextContents()).toEqual([count, count]);
    expect(await page.locator('.plan-step.is-done').count()).toBe(done ? 4 : 2);
    expect(await chat.locator('.plan-step-word').allTextContents()).toEqual([done ? 'Checked by you' : 'Needs check', 'Done']);
    expect(await button.textContent()).toBe(done ? 'Undo' : 'Mark as checked');
    expect(await worker.textContent()).toBe(await button.textContent());
  };
  await page.goto('http://plans.test/');
  await show();
  await chat.locator('.plan-step-row').first().click();
  await check(false);
  await shot('before');
  await button.evaluate(b => (b as HTMLButtonElement).click());
  await chat.getByRole('alert').waitFor();
  expect(fs.existsSync(file)).toBe(false);
  failSave = true;
  await button.click();
  await button.filter({ hasText: 'Mark as checked' }).waitFor();
  await chat.getByRole('alert').waitFor();
  await check(false);
  failSave = false;
  await button.press('Enter');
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
