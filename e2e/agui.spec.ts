// The canvas agent drives the screen (docs/agui.md), in the demo: its answer carries live widgets,
// the screen previews a question while it is typed (before send), and a scripted voice call opens
// and arranges panels through the same UI tools a live call uses.
//
// AGUI_APP=/Applications/Agent\ canvas.app/Contents/MacOS/Agent\ canvas runs it against an
// installed app (its demo profile, beside the owner's own window); AGUI_SHOTS sets where the
// screenshots go (default e2e/shots).
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const SHOTS = process.env.AGUI_SHOTS ?? 'e2e/shots';
const launch = (): Promise<ElectronApplication> => electron.launch({
  ...(process.env.AGUI_APP ? { executablePath: process.env.AGUI_APP, args: ['--demo'] } : { args: ['dist-electron/main.js', '--demo'] }),
  env: { ...process.env, AGENT_CANVAS_HIDDEN: '1' } as Record<string, string>,
});

async function closeApp(app: ElectronApplication): Promise<void> {
  const proc = app.process();
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
  proc.kill('SIGTERM');
  const deadline = setTimeout(() => proc.kill('SIGKILL'), 12_000);
  try { await closed; } finally { clearTimeout(deadline); }
}

async function ready(app: ElectronApplication): Promise<Page> {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('article.card').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

const boardCss = (page: Page) => page.evaluate(() => document.querySelector<HTMLStyleElement>('style[data-agui-board]')?.textContent ?? '');

async function openAgent(page: Page): Promise<void> {
  await page.getByTestId('agent-orb').click();
  await expect(page.getByLabel('Message the canvas agent')).toBeVisible();
  await expect(page.locator('.agent-flight')).toHaveCount(0);
}

test('the agent answers with live widgets in its chat', async () => {
  const app = await launch();
  try {
    const page = await ready(app);
    await openAgent(page);
    await page.getByLabel('Message the canvas agent').fill("What's going on?");
    await page.keyboard.press('Enter');
    const widget = page.locator('.chat-screen.is-agent [data-testid="agui-widget"]').first();
    await expect(widget).toBeVisible({ timeout: 20_000 });
    await expect(widget).toHaveAttribute('aria-label', 'The canvas now');
    // Bound: the needs-you list is the canvas's own, live; charts, a timeline and buttons draw.
    await expect(widget.locator('.agui-status[data-live] li').first()).toBeVisible();
    await expect(widget.locator('.agui-donut')).toBeVisible();
    await expect(widget.locator('.agui-timeline .agui-progress')).toBeVisible();
    await expect(widget.locator('.agui-btn')).toHaveCount(2);
    await expect(page.locator('.chat-screen.is-agent')).toContainText('Two sessions need you first');
    await widget.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/agui-chat-widgets.png` });

    // A button: "Fit the board" asks the page, not the model.
    await widget.getByRole('button', { name: 'Fit the board' }).click();
    await expect(widget.locator('.agui-note')).toHaveText(/whole board/);

    // The cut-off question: a live status list, and the rest of the board dims.
    await page.getByLabel('Message the canvas agent').fill('Which sessions were cut off?');
    await page.keyboard.press('Enter');
    const cut = page.locator('.chat-screen.is-agent [data-testid="agui-widget"][aria-label="Cut off"]');
    await expect(cut).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => boardCss(page)).toMatch(/opacity: var\(--filter-dim\)/);
    await page.screenshot({ path: `${SHOTS}/agui-chat-cutoff-filtered.png` });

    // A resumed thread has no globe in its header. Its planet must still reach the dock
    // while the actual conversation is becoming readable.
    const orb = page.getByTestId('agent-orb');
    await orb.click();
    await expect(page.locator('.agent-flight')).toHaveCount(0);
    const crossed = await orb.evaluate(button => new Promise<boolean>(resolve => {
      const deadline = performance.now() + 1500;
      (button as HTMLButtonElement).click();
      const sample = () => {
        const ball = document.querySelector('.agent-flight-orb');
        const panel = document.querySelector<HTMLElement>('.chat-screen.is-agent');
        const thread = panel?.querySelector('.desk');
        if (ball && panel && thread) {
          const box = ball.getBoundingClientRect();
          const dockLeft = innerWidth - panel.offsetWidth - parseFloat(getComputedStyle(panel).marginRight);
          const ink = Number(getComputedStyle(thread).opacity) * Number(getComputedStyle(panel).opacity);
          if (box.left + box.width / 2 > dockLeft && Number(getComputedStyle(ball).opacity) > 0.4 && ink > 0.4) {
            resolve(true);
            return;
          }
        }
        if (performance.now() >= deadline) resolve(false);
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    }));
    expect(crossed).toBe(true);
    await expect(cut).toBeVisible();
  } finally {
    await closeApp(app);
  }
});

test('the screen previews a question while it is typed, before send, and goes back', async () => {
  const app = await launch();
  try {
    const page = await ready(app);
    await openAgent(page);
    const field = page.getByLabel('Message the canvas agent');
    await field.pressSequentially("what's cut o", { delay: 30 });
    await field.pressSequentially('ff', { delay: 30 });
    // Nothing is sent: no user message in the chat, and no state change, only a ghost.
    const ghost = page.getByTestId('agui-ghost');
    await expect(ghost).toBeVisible();
    await expect(ghost).toHaveAttribute('data-intent', 'interrupted');
    await expect(ghost.locator('.agui-ghost-tag')).toHaveText('Preview');
    await page.screenshot({ path: `${SHOTS}/agui-predict-cutoff.png` });

    // "what needs me": the sessions that need the owner get a dashed outline, and their card.
    await field.fill('');
    await field.pressSequentially('what needs me', { delay: 30 });
    await expect(ghost).toHaveAttribute('data-intent', 'needs_you');
    await expect.poll(() => boardCss(page)).toMatch(/dashed/);
    await expect(ghost.locator('.agui-status li').first()).toBeVisible();
    await expect(page.locator('.chat-screen.is-agent .t-user, .chat-screen.is-agent [data-testid="user-item"]')).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/agui-predict-typing.png` });

    // More typing replaces the preview: "open …" offers sessions to open.
    await field.fill('');
    await expect(ghost).toHaveCount(0);
    await field.pressSequentially('open the purchases', { delay: 20 });
    const chips = page.getByTestId('agui-suggestions');
    await expect(chips.getByRole('button').first()).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/agui-predict-open.png` });

    // Usage previews the usage card; Esc drops the preview and keeps the text.
    await field.fill('how much usage this week');
    await expect(ghost).toHaveAttribute('data-intent', 'usage');
    await page.keyboard.press('Escape');
    await expect(ghost).toHaveCount(0);
    await expect(field).toHaveValue('how much usage this week');
  } finally {
    await closeApp(app);
  }
});

test('on a call, the agent opens and arranges panels as it talks', async () => {
  const app = await launch();
  try {
    const page = await ready(app);
    await page.evaluate(() => window.agentCanvasVoice!.preview(true, 'arrange', 8000));
    await expect(page.getByTestId('call-layer')).toBeVisible();
    // A widget on the stage, the board filtered, the activity log open, the panel resized.
    const stageWidget = page.locator('.voice-stage [data-testid="agui-widget"]');
    await expect(stageWidget).toBeVisible({ timeout: 20_000 });
    await expect(stageWidget).toHaveAttribute('aria-label', 'Needs you');
    await expect.poll(() => boardCss(page), { timeout: 20_000 }).toMatch(/--filter-dim/);
    await expect(page.locator('#activity-log')).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: `${SHOTS}/agui-call-arranged.png` });
    await expect.poll(async () => (await page.locator('.chat-screen.is-agent').boundingBox())?.width ?? 0, { timeout: 20_000 }).toBeGreaterThan(700);
    await page.screenshot({ path: `${SHOTS}/agui-call-wide.png` });
  } finally {
    await closeApp(app);
  }
});
