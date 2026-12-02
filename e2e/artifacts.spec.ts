// A session's artifacts (web/src/artifacts, server/artifacts), in the demo: the strip on the card
// and in the chat, the viewer's Plan, Tasks, Diff and Walkthrough, a comment on selected text, on
// a diff line and on a region of a screenshot, how each reaches a session that is idle, running a
// turn here, or running elsewhere (queued in its own queue), resolving a thread, and "To look at"
// opening the walkthrough. Screenshots are dev-build evidence (the built app's demo, not the
// installed app).
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const artifactRoot = process.env.AGENT_CANVAS_ARTIFACTS ?? path.join(os.homedir(), '.agent-canvas/artifacts');
const sessionId = process.env.CODEX_THREAD_ID ?? process.env.CLAUDE_CODE_SESSION_ID;
const SHOTS = sessionId ? path.join(artifactRoot, sessionId, 'artifacts-e2e') : path.join(artifactRoot, 'inbox', 'artifacts-e2e');
fs.mkdirSync(SHOTS, { recursive: true });
const launch = (env: Record<string, string> = {}): Promise<ElectronApplication> =>
  electron.launch({ args: ['dist-electron/main.js', '--demo'], env: { ...process.env, AGENT_CANVAS_HIDDEN: '1', ...env } as Record<string, string> });

async function closeApp(app: ElectronApplication): Promise<void> {
  const proc = app.process();
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
  proc.kill('SIGTERM');
  const deadline = setTimeout(() => proc.kill('SIGKILL'), 12_000);
  try { await closed; } finally { clearTimeout(deadline); }
}

const card = (page: Page, id: string): Locator => page.locator(`.card[data-card-id="${id}"]`);
const tab = (page: Page, name: string): Locator => page.getByTestId('artifacts-panel').getByRole('tab', { name: new RegExp(`^${name}`) });

/** Selects `text` inside the element, as a drag over it would. */
async function selectText(scope: Locator, text: string): Promise<void> {
  await scope.evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = (node as Text).data.indexOf(wanted);
      if (at === -1) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      const sel = document.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    throw new Error(`"${wanted}" is not in the text`);
  }, text);
}

async function comment(page: Page, scope: Locator, text: string): Promise<void> {
  const box = scope.locator('.af-draft textarea');
  await expect(box).toBeFocused();
  await box.fill(text);
  await page.keyboard.press('Enter');
  await expect(scope.locator('.af-draft')).toHaveCount(0);
}

test('artifacts: the strip, the four views, and comments on text, a diff line and a screenshot region', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await expect(page.locator('article.card').first()).toBeVisible();

    // The card: compact icons with counts. A session with nothing kept shows no strip.
    const purchases = card(page, 'demo-purchases');
    const strip = purchases.getByTestId('card-artifacts');
    await expect(strip.locator('[data-tab="tasks"]')).toHaveText('5/5');
    await expect(strip.locator('[data-tab="diff"]')).toHaveText('3');
    await expect(strip.locator('[data-tab="walkthrough"]')).toHaveText('2');
    await expect(strip.locator('[data-tab="plan"]')).toHaveAttribute('title', 'Plan');
    await expect(card(page, 'demo-preview').getByTestId('card-artifacts')).toHaveCount(0);
    // A session with no screenshots, recordings or checks does not claim a walkthrough.
    await expect(card(page, 'demo-reconnect').getByTestId('card-artifacts').locator('[data-tab="walkthrough"]')).toHaveCount(0);
    await purchases.screenshot({ path: `${SHOTS}/artifacts-card.png` });

    // A press on the card's Diff icon opens the chat on the diff.
    await strip.locator('[data-tab="diff"]').click();
    const panel = page.getByTestId('artifacts-panel');
    await expect(panel).toBeVisible();
    await expect(tab(page, 'Diff')).toHaveAttribute('aria-selected', 'true');
    await expect(panel.getByTestId('artifact-file')).toHaveCount(3);

    // Back to the chat: the same four as named chips.
    await page.getByTestId('artifacts-close').click();
    await expect(panel).toHaveCount(0);
    const chips = page.getByTestId('chat-artifacts');
    await expect(chips.locator('.af-chip')).toHaveText(['Plan', 'Tasks5/5', 'Diff3', 'Walkthrough2']);
    await page.screenshot({ path: `${SHOTS}/artifacts-chat-strip.png` });

    // Plan: select text, comment. It goes to the session quoting what was selected.
    await chips.locator('[data-tab="plan"]').click();
    const plan = panel.getByTestId('artifact-plan-text');
    await expect(plan).toContainText('Choose the id by environment');
    await selectText(plan, 'Stop forcing');
    await page.getByTestId('comment-selection').click();
    await expect(plan.locator('.af-draft .af-quote')).toHaveText('Stop forcing');
    await comment(page, plan, 'Why not remove the flag entirely?');
    const planThread = plan.getByTestId('comment-thread');
    await expect(planThread).toHaveCount(1);
    await expect(planThread.getByTestId('comment-state')).toHaveText('Open');
    await expect(planThread).toContainText('Why not remove the flag entirely?');
    await expect(planThread.getByTestId('comment-delivery')).toHaveText('Sent');
    await expect(panel.getByTestId('comment-note')).toBeVisible();
    // The session's answer shows under the comment it answers.
    await expect(planThread.locator('.af-msg.is-session')).toContainText('Found it', { timeout: 20_000 });
    await page.screenshot({ path: `${SHOTS}/artifacts-plan-comment.png` });

    // Tasks: the session's list, drawn by the widget catalogue's timeline.
    await tab(page, 'Tasks').click();
    await expect(panel.getByTestId('artifact-tasks').locator('.wk-steps > li')).toHaveCount(5);
    await expect(panel.getByTestId('artifact-tasks')).toContainText('5 of 5');
    await page.screenshot({ path: `${SHOTS}/artifacts-tasks.png` });

    // Diff: a comment on a run of lines sits under them.
    await tab(page, 'Diff').click();
    const file = panel.locator('[data-testid="artifact-file"][data-file="src/purchases/products.ts"]');
    const lines = file.getByTestId('diff-line');
    await lines.nth(4).click();
    await lines.nth(5).click({ modifiers: ['Shift'] });
    await expect(file.locator('.ln.is-picked')).toHaveCount(2);
    await comment(page, file, 'Keep the sandbox id as the default here.');
    const diffThread = file.getByTestId('comment-thread');
    await expect(diffThread).toHaveCount(1);
    await expect(diffThread).toHaveAttribute('aria-label', 'Comment on lines 4–5');
    await expect(diffThread).toContainText('Keep the sandbox id as the default here.');
    await expect(diffThread.getByTestId('comment-delivery')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/artifacts-diff-comment.png` });

    // Walkthrough: its facts and checks, and a comment on a dragged region of a screenshot.
    await tab(page, 'Walkthrough').click();
    const walk = panel.getByTestId('artifact-walkthrough');
    await expect(walk).toContainText('Purchases work in production');
    await expect(walk).toContainText('1.8.2');
    await expect(walk.getByTestId('artifact-checks').locator('li')).toHaveCount(4);
    await expect(walk.getByTestId('artifact-gallery').locator('li')).toHaveCount(2);
    await expect(walk.getByTestId('artifact-stage')).toHaveCount(0);
    const opener = walk.getByRole('button', { name: 'Open The shop after the fix' });
    // Menu selections stay native. Inspect the commands here without opening Finder
    // or replacing the owner's clipboard in an automated run.
    const menus = await app.evaluateHandle(({ Menu }) => {
      const rows: string[][] = [];
      Menu.prototype.popup = function () { rows.push(this.items.filter(i => i.type !== 'separator').map(i => i.label)); };
      return rows;
    });
    await opener.click({ button: 'right' });
    const actions = ['Copy Image', 'Save Image As…', 'Reveal in Finder', 'Open in Default App'];
    await expect.poll(() => menus.evaluate(rows => rows.at(-1))).toEqual(actions);
    await expect(walk.getByTestId('artifact-stage')).toHaveCount(0);
    await opener.press('Enter');
    const viewer = walk.getByRole('dialog', { name: 'Walkthrough media viewer' });
    await expect(viewer).toContainText('1 / 2');
    await viewer.getByRole('button', { name: 'File actions' }).click();
    await expect.poll(() => menus.evaluate(rows => rows.length)).toBe(2);
    await viewer.getByRole('button', { name: 'Zoom in' }).click();
    await page.keyboard.press('ArrowRight');
    await expect(viewer).toContainText('Purchase sheet on a production build · pass');
    await page.keyboard.press('ArrowLeft');
    await expect(viewer).toContainText('1 / 2');
    await viewer.getByRole('button', { name: 'Mark region' }).click();
    const surface = walk.getByTestId('region-surface');
    await expect(walk.locator('.af-stage-frame img')).toHaveJSProperty('complete', true);
    await surface.scrollIntoViewIfNeeded();
    const box = (await surface.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.25);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.7, { steps: 6 });
    await page.mouse.up();
    const stage = walk.getByTestId('artifact-stage');
    await comment(page, stage, 'This card is cut off at the bottom.');
    const shotThread = stage.getByTestId('comment-thread');
    await expect(shotThread).toHaveCount(1);
    await expect(shotThread).toHaveAttribute('aria-label', 'Comment on Region 1');
    await expect(stage.getByTestId('region-mark')).toHaveCount(1);
    await expect(shotThread.getByTestId('comment-delivery')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/artifacts-walkthrough-region.png` });

    // Resolving a thread drops the count on the card and its strip.
    await shotThread.getByRole('button', { name: 'Resolve' }).click();
    await expect(shotThread.getByTestId('comment-state')).toHaveText('Resolved');
    // A resolved thread's region shows only while the pointer is on the thread.
    await page.mouse.move(4, 4);
    await expect(stage.getByTestId('region-mark')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    await expect(walk.getByTestId('artifact-stage')).toHaveCount(0);
    await page.getByTestId('artifacts-close').click();
    await expect(page.getByTestId('open-comments')).toHaveText('2 open');
    await expect(strip.locator('.is-open')).toHaveText('2');

    // Closing the chat and opening it again: the threads are where they were, resolved or not.
    await page.keyboard.press('Escape');
    await expect(page.locator('.chat-screen')).toHaveCount(0);
    await strip.locator('[data-tab="walkthrough"]').click();
    await expect(tab(page, 'Walkthrough')).toHaveAttribute('aria-selected', 'true');
    await panel.getByRole('button', { name: 'Open The shop after the fix' }).click();
    const again = panel.getByTestId('artifact-stage').getByTestId('comment-thread');
    await expect(again.getByTestId('comment-state')).toHaveText('Resolved');
    await again.getByRole('button', { name: 'Reopen' }).click();
    await expect(again.getByTestId('comment-state')).toHaveText('Open');
    await page.keyboard.press('Escape');
    await tab(page, 'Plan').click();
    await expect(panel.getByTestId('artifact-plan-text').getByTestId('comment-thread')).toContainText('Why not remove the flag entirely?');
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

test('artifacts: the gallery loads posters only, and the player and zoomed image leave on close', async () => {
  const app = await launch({ AGENT_CANVAS_DEMO_ARTIFACTS: 'all' });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const full: string[] = [];
    page.on('request', req => {
      const u = new URL(req.url());
      if (u.protocol === 'canvas-media:' && u.hostname === 'artifact' && u.searchParams.get('size') === 'full') full.push(u.href);
    });
    await card(page, 'demo-purchases').getByTestId('card-artifacts').locator('[data-tab="walkthrough"]').click();
    const poster = page.getByRole('button', { name: 'Open Recording playback sample' });
    await poster.scrollIntoViewIfNeeded();
    await expect.poll(() => poster.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    expect(full).toHaveLength(0);
    await expect(page.locator('.af-stage-video')).toHaveCount(0);
    await poster.press('Enter');
    const viewer = page.getByRole('dialog', { name: 'Walkthrough media viewer' });
    const player = viewer.locator('video');
    await expect.poll(() => player.evaluate((el: HTMLVideoElement) => el.videoWidth)).toBe(128);
    await player.evaluate(async (el: HTMLVideoElement) => { el.muted = true; await el.play(); });
    await expect.poll(() => player.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(0);
    await viewer.getByRole('button', { name: 'Comment at this moment' }).click();
    await expect(player).toHaveJSProperty('paused', true);
    await viewer.getByRole('button', { name: 'Cancel', exact: true }).click();
    await viewer.getByRole('button', { name: 'Previous item' }).click();
    await expect(player).toHaveCount(0);
    const image = viewer.getByTestId('region-surface');
    await image.dblclick();
    await expect(viewer.getByRole('button', { name: 'Actual size' })).toHaveText('100%');
    await viewer.getByRole('button', { name: 'Zoom in' }).click({ clickCount: 3 });
    const before = (await image.boundingBox())!;
    const area = (await viewer.locator('.af-inspect').boundingBox())!;
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width / 2 + 90, area.y + area.height / 2 + 50, { steps: 5 });
    await page.mouse.up();
    expect((await image.boundingBox())!.x).toBeGreaterThan(before.x + 50);
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await expect(poster).toBeFocused();
  } finally { await closeApp(app); }
});

test('artifacts: a comment steers a running turn, and is queued for a session another app runs', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await expect(page.locator('article.card').first()).toBeVisible();
    const panel = page.getByTestId('artifacts-panel');

    // A session running its turn in this app takes the comment into that turn.
    await card(page, 'demo-reconnect').getByTestId('card-artifacts').locator('[data-tab="diff"]').click();
    const file = panel.getByTestId('artifact-file');
    await file.getByTestId('diff-line').nth(3).click();
    await comment(page, file, 'Name the 180 ms: it is the exit duration.');
    const running = file.getByTestId('comment-thread');
    await expect(running.getByTestId('comment-delivery')).toHaveText('Sent into the running turn');
    await page.screenshot({ path: `${SHOTS}/artifacts-steered.png` });
    await page.getByTestId('artifacts-close').click();
    await page.keyboard.press('Escape');

    // One that another app runs cannot be interrupted from here: the comment waits in its queue.
    await card(page, 'demo-dbviz').getByTestId('card-artifacts').locator('[data-tab="plan"]').click();
    const plan = panel.getByTestId('artifact-plan-text');
    await selectText(plan, 'largest first');
    await page.getByTestId('comment-selection').click();
    await comment(page, plan, 'Smallest first reads better here.');
    const queued = plan.getByTestId('comment-thread');
    await expect(queued.getByTestId('comment-delivery')).toHaveText('Queued: goes out when its turn ends');
    await page.screenshot({ path: `${SHOTS}/artifacts-queued.png` });
    // It is the chat's own queue: listed above the composer, and its card says so.
    await page.getByTestId('artifacts-close').click();
    const list = page.getByRole('region', { name: 'Queued messages' });
    await expect(list.locator('li')).toHaveCount(1);
    await expect(list).toContainText('Comment on your plan');
    // Taken back there, the thread says it never went.
    await list.getByRole('button', { name: /Cancel the queued message/ }).click();
    await expect(list).toHaveCount(0);
    await page.getByTestId('chat-artifacts').locator('[data-tab="plan"]').click();
    await expect(plan.getByTestId('comment-delivery')).toHaveText('Taken back before it was sent', { timeout: 15_000 });
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

test('artifacts: "To look at" opens the walkthrough, from the card and from the chat', async () => {
  // The demo's cards follow their scripted turns; one asked for screenshots takes real ones.
  const app = await launch({ AGENT_CANVAS_DEMO_TURNS: '1' });
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await expect(page.locator('article.card').first()).toBeVisible();
    const panel = page.getByTestId('artifacts-panel');
    const ask = async (id: string) => {
      await card(page, id).click();
      const box = page.locator('.chat-screen .desk textarea').last();
      await box.fill('Take screenshots of the canvas when the tests pass');
      await page.keyboard.press('Enter');
      await page.locator('.chat-screen .t-ask').getByRole('button', { name: 'Allow once', exact: true }).click();
    };

    // From the card: a turn that finished with its chat closed left screenshots to look at.
    const preview = card(page, 'demo-preview');
    await expect(preview.getByTestId('card-artifacts')).toHaveCount(0);
    await ask('demo-preview');
    await page.keyboard.press('Escape');
    await expect(page.locator('.chat-screen')).toHaveCount(0);
    await expect(preview).toHaveClass(/is-look/, { timeout: 30_000 });
    await expect(preview.getByTestId('card-artifacts').locator('[data-tab="walkthrough"]')).toHaveText('2', { timeout: 15_000 });
    await preview.locator('.title').click();
    await expect(panel).toBeVisible();
    await expect(tab(page, 'Walkthrough')).toHaveAttribute('aria-selected', 'true');
    await panel.getByTestId('artifact-gallery').getByRole('button').first().click();
    const stage = panel.getByTestId('artifact-stage');
    await expect(stage.locator('.af-stage-frame img')).toHaveJSProperty('complete', true);
    expect(await stage.locator('.af-stage-frame img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100);
    // It is put together from what the session saved; nothing claims to be the session's own summary.
    await expect(panel.getByTestId('artifact-walkthrough')).toContainText('it wrote no walkthrough of its own');
    await page.waitForTimeout(700); // the panel has finished opening
    await page.screenshot({ path: `${SHOTS}/artifacts-look-from-card.png` });
    await page.keyboard.press('Escape');
    // Looking is looking: the card is no longer "To look at".
    await expect(preview).not.toHaveClass(/is-look/);
    await page.getByTestId('artifacts-close').click();
    await page.keyboard.press('Escape');

    // From the chat: the turn ends while the chat is open, and its "To look at" line opens it.
    const older = page.locator('[data-zone-id="folder:garden-sim"]').getByRole('button', { name: /older/i });
    if (await older.getAttribute('aria-expanded') === 'false') await older.click();
    await ask('demo-codex');
    const line = page.locator('.chat-screen .t-done.is-look');
    await expect(line).toBeVisible({ timeout: 30_000 });
    await expect(panel).toHaveCount(0);
    await line.getByTestId('look-open').click();
    await expect(panel).toBeVisible();
    await expect(tab(page, 'Walkthrough')).toHaveAttribute('aria-selected', 'true');
    await expect(panel.getByTestId('artifact-gallery').locator('li')).toHaveCount(2);
    await page.waitForTimeout(700); // the panel has finished opening
    await page.screenshot({ path: `${SHOTS}/artifacts-look-from-chat.png` });
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});
