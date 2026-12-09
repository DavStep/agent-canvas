import { pickDropdown, expectChoices, expectAbsentChoices } from './dropdown.ts';
// A voice call with the canvas agent, scripted (web/src/voice/preview.ts): no microphone, no key,
// no sound. The call talks about the demo's needs-you session, so the canvas glides to its card
// and lights it; then a card goes on the stage, is pinned, and the stage is cleared.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const launch = (env: Record<string, string> = {}): Promise<ElectronApplication> =>
  electron.launch({ args: ['dist-electron/main.js', '--demo'], env: { ...process.env, ...env, AGENT_CANVAS_HIDDEN: '1' } as Record<string, string> });

async function closeApp(app: ElectronApplication): Promise<void> {
  const proc = app.process();
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
  proc.kill('SIGTERM');
  const deadline = setTimeout(() => proc.kill('SIGKILL'), 12_000);
  try { await closed; } finally { clearTimeout(deadline); }
}

const boardTransform = (page: Page) => page.locator('.board').evaluate((el) => (el as HTMLElement).style.transform);
/** The selector the call's light is on, from its style rule, or null. */
const litRule = (page: Page) => page.evaluate(() => document.querySelector<HTMLStyleElement>('style[data-voice-light]')?.textContent ?? null);

test('a scripted call glides to the session it names, lights it, and pins and clears the stage', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.reload();
    await expect(page.locator('article.card').first()).toBeVisible();
    // Scroll the cards out of sight: the view travels to a card only when it is not in view
    // (one already in view stays where the owner sees it, and is just lit).
    const desk = (await page.locator('.workspace').boundingBox())!;
    await page.mouse.move(desk.x + desk.width / 2, desk.y + desk.height / 2);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 300);
    await expect(page.locator('.board [data-card-id]').first()).not.toBeInViewport();
    const before = await boardTransform(page);

    // At speaking pace: each step stays up for seconds, so a slow screenshot cannot miss one.
    await page.evaluate(() => window.agentCanvasVoice!.preview());

    // The call opens the agent's panel with its layer, and the globe button wears the call.
    const layer = page.getByTestId('call-layer');
    await expect(layer).toBeVisible();
    await expect(page.getByTestId('agent-orb')).toHaveAttribute('data-call', 'on');
    await expect(page.getByTestId('agent-orb')).toHaveAttribute('aria-label', /on a call/);
    // voicestage's Panel call view: the globe (the bottom-left one's, ringed), its caption, and the
    // call composer with the state, the Alpha pill, the mode, and round Mute and End.
    await expect(layer.locator('[data-testid="call-globe"] canvas[data-ring="on"]')).toHaveCount(1);
    await expect(layer.locator('.call-composer .call-alpha')).toHaveText('Alpha');
    await expect(layer.locator('.call-mode')).toHaveText('Preview');
    // The button keeps its own globe through the call: one ringed canvas, nothing laid over it.
    await expect(page.locator('[data-testid="agent-orb"] canvas[data-ring="on"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="agent-orb"] .agent-call-slot')).toHaveCount(0);

    // "What needs me right now?": the light lands on the needs-you card, and the view travels there.
    await expect.poll(() => litRule(page), { timeout: 20_000 }).toMatch(/data-card-id=/);
    const rule = (await litRule(page))!;
    const id = /data-card-id="([^"]+)"/.exec(rule)![1]!.replace(/\\/g, '');
    const card = page.locator(`.board [data-card-id="${id}"]`);
    await expect(card).toHaveClass(/needs|waiting/);
    // A soft glow, not a thick outline.
    await expect(card).toHaveCSS('outline-style', 'none');
    expect(rule).toMatch(/--stage-glow/);
    await expect.poll(() => boardTransform(page)).not.toBe(before);
    await expect(card).toBeInViewport();
    // No arrow beside it.
    await expect(page.locator('.stage-pointer, [data-testid="stage-pointer"]')).toHaveCount(0);
    // The light is a ring, never a side stripe.
    expect(rule).not.toMatch(/border-left|inset -?\d+px 0/);
    await expect(layer.getByTestId('call-status')).toBeVisible();
    await expect(layer.locator('.call-said')).toContainText(/\w/);

    // The session goes up on the stage, and "Pin that" pins it.
    const stage = page.getByTestId('voice-stage');
    const sessionCard = stage.locator(`[data-stage-card^="session-"]`);
    await expect(sessionCard).toBeVisible({ timeout: 20_000 });
    await expect(sessionCard).toHaveClass(/is-pinned/, { timeout: 20_000 });
    await page.screenshot({ path: 'e2e/shots/voice-call.png' });

    // Usage joins it; "Clear the stage" takes it off and keeps the pinned card.
    await expect(stage.locator('[data-stage-card="usage"]')).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: 'e2e/shots/voice-stage.png' });
    await expect(stage.locator('[data-stage-card="usage"]')).toHaveCount(0, { timeout: 20_000 });
    await expect(sessionCard).toBeVisible();

    // "Clear everything": the stage and the light are gone.
    await expect(stage).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(() => litRule(page)).toBeNull();

    // Mute, then Esc hangs up; the globe button is the agent's orb again.
    await layer.getByTestId('call-mute').click();
    await expect(layer.getByTestId('call-mute')).toHaveAttribute('aria-pressed', 'true');
    await expect(layer.getByTestId('call-status')).toHaveText(/Muted/);
    await page.keyboard.press('Escape');
    await expect(layer).toHaveCount(0);
    await expect(page.getByTestId('agent-orb')).not.toHaveAttribute('data-call', 'on');
    // Esc ended the call only: the panel is still open, with the microphone to call again.
    await expect(page.getByTestId('composer-mic')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await closeApp(app);
  }
});

test('the preview opens on its own with AGENT_CANVAS_VOICE_PREVIEW=layer, and goes full screen', async () => {
  const app = await launch({ AGENT_CANVAS_VOICE_PREVIEW: 'layer' });
  try {
    const page = await app.firstWindow();
    const layer = page.getByTestId('call-layer');
    await expect(layer).toBeVisible({ timeout: 15_000 });
    await expect(layer.locator('[data-testid="call-globe"] canvas')).toHaveCount(1);
    // Pointing at the canvas docks the call, so go full screen once the script has said its piece.
    await expect(layer.locator('.call-said')).toContainText('Anything else?', { timeout: 40_000 });
    await layer.getByRole('button', { name: 'Full screen call' }).click();
    await expect(layer).toHaveClass(/is-full/);
    await page.waitForTimeout(400);
    await page.screenshot({ path: 'e2e/shots/voice-full.png' });
    await layer.getByTestId('call-end').click();
    await expect(layer).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});

test('Settings → Voice, and the microphone in the permissions sheet', async () => {
  const app = await launch({ AGENT_CANVAS_DEMO_PERMISSIONS: JSON.stringify({ notifications: 'on', microphone: 'not-asked' }) });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Profile and usage' }).click();
    const profile = page.getByRole('dialog', { name: 'Settings' });
    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'General', exact: true }).click();
    const voice = profile.getByTestId('voice-settings');
    await voice.scrollIntoViewIfNeeded();
    // The local neural voices by default: four voices as cards, the Butler picked, each with a
    // Preview; the download's size and state; Speed and Volume. (The demo downloads nothing.)
    const engine = voice.getByRole('combobox', { name: 'Voice engine', exact: true });
    await expect(engine).toHaveAttribute('value', 'neural');
    const cards = voice.getByTestId('voice-cards');
    await expect(cards.getByRole('radio')).toHaveCount(4);
    await expect(cards.getByRole('radio', { name: /Butler/ })).toBeChecked();
    for (const name of ['Butler', 'Warm', 'Clear', 'Natural']) await expect(voice.getByRole('button', { name: `Preview ${name}` })).toBeVisible();
    await expect(voice.getByTestId('voice-download-status')).toHaveText(/Not downloaded yet · 107 MB/);
    const speed = voice.getByRole('slider', { name: 'Speed' });
    const volume = voice.getByRole('slider', { name: 'Volume' });
    await expect(speed).toHaveValue('1');
    await speed.press('ArrowRight');
    await expect(speed).toHaveAttribute('aria-valuetext', '1.05×');
    await speed.press('ArrowLeft');
    await expect(speed).toHaveValue('1');
    await volume.click({ position: { x: 80, y: 14 } });
    await expect(volume).toHaveAttribute('aria-valuetext', '50%');
    await volume.press('End');
    await expect(volume).toHaveValue('1');
    await cards.getByRole('radio', { name: /Butler/ }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(cards.getByRole('radio', { name: /Warm/ })).toBeChecked();
    await cards.getByRole('radio', { name: /Clear/ }).click();
    await expect(cards.getByRole('radio', { name: /Clear/ })).toBeChecked();
    await expect(cards.getByRole('radio', { name: /Butler/ })).not.toBeChecked();
    await page.waitForTimeout(300);
    await voice.screenshot({ path: 'e2e/shots/voice-settings-local.png' });
    await voice.getByRole('button', { name: 'Preview Butler' }).click();
    const sample = voice.getByRole('button', { name: 'Stop preview of Butler' });
    await expect(sample.locator('.voice-wave rect.played').first()).toBeVisible();
    await sample.click();
    await expect(voice.getByRole('button', { name: 'Preview Butler' })).toBeVisible();
    await expect(cards.getByRole('radio', { name: /Clear/ })).toBeChecked();
    await cards.getByRole('radio', { name: /Butler/ }).click();

    // The Mac's voices: nothing picked is the butler, a British man (Daniel on a Mac without
    // downloads), named in the picker, with a Preview beside it; no novelty voices offered.
    await pickDropdown(engine, 'system');
    const speaking = voice.getByRole('combobox', { name: 'Speaking voice', exact: true });
    await expect(speaking).toHaveAttribute('value', '');
    await expectChoices(speaking, [/^(Automatic · \S|System voice)/], true);
    await expectAbsentChoices(speaking, ['Eddy', 'Rocko', 'Grandpa', 'Reed', 'Zarvox']);
    await expect(voice.getByTestId('voice-preview')).toHaveText('Preview');
    await expect(voice.getByLabel('Speed')).toBeVisible();
    await voice.screenshot({ path: 'e2e/shots/voice-settings-speech.png' });
    await pickDropdown(engine, 'realtime');
    // Realtime: cedar by default; its Preview needs a key.
    await expect(voice.getByRole('combobox', { name: 'Realtime voice', exact: true })).toHaveAttribute('value', 'cedar');
    await expect(voice.getByTestId('voice-preview')).toBeDisabled();
    await expect(voice.getByLabel('Speed')).toHaveCount(0);
    // The key goes to the Keychain through main; a malformed one is refused there.
    const key = voice.getByLabel('OpenAI API key for voice');
    await expect(key).toHaveAttribute('placeholder', /Paste API key/);
    await page.waitForTimeout(300);
    await voice.screenshot({ path: 'e2e/shots/voice-settings.png' });
    await pickDropdown(engine, 'neural');

    await profile.getByRole('button', { name: 'Review permissions' }).click();
    const sheet = page.getByRole('dialog', { name: 'Permissions and agent setup' });
    await expect(sheet.getByText('Microphone', { exact: true })).toBeVisible();
    await sheet.getByRole('button', { name: 'Allow the microphone' }).click();
    await expect(sheet.getByRole('button', { name: 'Allow the microphone' })).toHaveCount(0);
  } finally {
    await closeApp(app);
  }
});

test('a speech call (no key) talks in the canvas agent’s own conversation', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await page.getByTestId('agent-orb').click();
    await expect(page.getByTestId('agent-start')).toBeVisible();
    // The canvas agent's composer is every chat's: its voice button round beside a round Send,
    // the light under it off, and no status line while nothing is going on.
    const composer = page.locator('.chat-screen.is-agent .composer');
    await expect(composer.locator('.cp-end > [data-testid="composer-mic"].cp-round + .send.cp-round')).toBeVisible();
    await expect(composer.locator('.cp-glow')).toHaveAttribute('data-active', 'no');
    await expect(composer.getByTestId('composer-status')).toHaveCount(0);
    await expect(page.locator('.chat-screen.is-agent .cp-field')).toHaveAttribute('placeholder', 'What needs me right now?');
    await page.getByTestId('composer-mic').click();
    const layer = page.getByTestId('call-layer');
    await expect(layer.getByText('Speech', { exact: true })).toBeVisible();
    // The demo has no microphone to hear with: the call says to type.
    await expect(layer.getByTestId('call-status')).toHaveText(/Type to talk|Speaking|Listening/);
    await layer.getByLabel('Type to the agent').fill('What needs me right now?');
    await layer.getByLabel('Type to the agent').press('Enter');
    // The turn starts the agent's conversation, marked as spoken; the panel follows it.
    await expect(page.locator('.chat-screen.is-agent .desk')).toContainText('What needs me right now?', { timeout: 15_000 });
    await expect(layer.locator('.call-heard')).toContainText('What needs me right now?');
    await expect(layer).toBeVisible();
    // The agent's reply is read out (silently in a hidden run) and captioned as it goes.
    await expect(layer.locator('.call-said')).not.toHaveText(/Type to me below/, { timeout: 30_000 });
    await expect(layer.locator('.call-said')).toContainText(/\w{3}/);
    await page.screenshot({ path: 'e2e/shots/voice-speech.png' });
    // "Bye" ends the call from the app itself, after its goodbye.
    await layer.getByLabel('Type to the agent').fill('Bye');
    await layer.getByLabel('Type to the agent').press('Enter');
    await expect(layer).toHaveCount(0, { timeout: 10_000 });
  } finally {
    await closeApp(app);
  }
});

test('the composer’s light rises with the microphone and falls back in silence', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await page.getByTestId('agent-orb').click();
    await page.evaluate(() => void window.agentCanvasVoice!.preview());
    const composer = page.getByTestId('call-layer').locator('.call-composer');
    await expect(composer.locator('.cp-glow')).toHaveAttribute('data-active', 'yes', { timeout: 10_000 });
    const dome = composer.locator('.cp-glow-dome');
    const shape = () => dome.evaluate((el) => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      return { y: m.d, x: m.a, opacity: Number(getComputedStyle(el).opacity) };
    });
    await page.evaluate(() => window.agentCanvasVoice!.micLevel(1));
    await expect.poll(async () => (await shape()).y, { timeout: 3000 }).toBeGreaterThan(0.95);
    const loud = await shape();
    expect(loud.opacity).toBeGreaterThan(0.95);
    expect(loud.x).toBeGreaterThan(0.95);
    await page.evaluate(() => window.agentCanvasVoice!.micLevel(0));
    await expect.poll(async () => (await shape()).y, { timeout: 3000 }).toBeLessThan(0.2);
    const quiet = await shape();
    expect(quiet.opacity).toBeGreaterThan(0.2);
    expect(quiet.opacity).toBeLessThan(0.5);
    // Muted, the light goes out.
    await page.getByTestId('call-mute').click();
    await expect(composer.locator('.cp-glow')).toHaveAttribute('data-active', 'no');
    await expect.poll(async () => (await shape()).opacity, { timeout: 3000 }).toBe(0);
    await page.evaluate(() => window.agentCanvasVoice!.micLevel(null));
    await page.evaluate(() => window.agentCanvasVoice!.call.hangUp(null));
  } finally {
    await closeApp(app);
  }
});

test('every chat’s composer is drawn the same', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await page.locator('article.card').first().click();
    const composer = page.locator('.chat-screen:not(.is-agent) .composer');
    await expect(composer).toBeVisible();
    await expect(composer.locator('.cp-end > .send.cp-round')).toBeVisible();
    await expect(composer.locator('.cp-bar > .picker').first()).toBeVisible();
    const look = await composer.evaluate((el) => {
      const field = el.querySelector('.cp-field')!;
      const send = el.querySelector('.send')!;
      return { radius: getComputedStyle(el).borderTopLeftRadius, font: getComputedStyle(field).fontFamily, round: getComputedStyle(send).borderTopLeftRadius };
    });
    expect(look.radius).toBe('14px');
    expect(look.font).toMatch(/mono/i);
    expect(look.round).toBe('50%');
  } finally {
    await closeApp(app);
  }
});

// The owner's words as they speak: the listener's guesses go from the main process down the real
// voice:heard channel (here the demo's stand-in listener, AGENT_CANVAS_DEMO_LISTENER=1, with the
// test pushing what it "heard"), stream into the composer in monospace, and the finished words
// replace them once the utterance ends.
const hear = (app: ElectronApplication, e: Record<string, unknown>) =>
  app.evaluate(({ BrowserWindow }, ev) => { BrowserWindow.getAllWindows()[0]!.webContents.send('voice:heard', ev); }, e);

test('a call shows the owner’s words in its composer while they are still speaking', async () => {
  const app = await launch({ AGENT_CANVAS_DEMO_LISTENER: '1' });
  try {
    const page = await app.firstWindow();
    await page.getByTestId('agent-orb').click();
    await page.getByTestId('composer-mic').click();
    const layer = page.getByTestId('call-layer');
    // The listener is held while the greeting is read out; it hears once the call listens.
    await expect(layer.getByTestId('call-status')).toHaveClass(/is-listening/, { timeout: 15_000 });
    const heard = layer.locator('.call-heard');
    await hear(app, { type: 'partial', text: 'What I meant' });
    await expect(heard).toHaveText('What I meant');
    await expect(heard).toHaveClass(/is-partial/);
    await hear(app, { type: 'partial', text: 'What I meant more is an overview of my card spend' });
    await expect(heard).toHaveText('What I meant more is an overview of my card spend');
    const look = await heard.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      // The words are on top: nothing in the composer covers their middle.
      const top = document.elementFromPoint(r.left + 12, r.top + r.height / 2);
      return { font: s.fontFamily, color: s.color, opacity: s.opacity, visibility: s.visibility, h: r.height, w: r.width, covered: top !== null && top !== el && !el.contains(top) && top.tagName !== 'TEXTAREA' };
    });
    expect(look.font).toMatch(/mono/i);
    expect(look.h).toBeGreaterThan(15);
    expect(look.w).toBeGreaterThan(100);
    expect(look.visibility).toBe('visible');
    expect(Number(look.opacity)).toBe(1);
    expect(look.color).not.toBe('rgba(0, 0, 0, 0)');
    expect(look.covered).toBe(false);
    await page.screenshot({ path: 'e2e/shots/voice-heard-partial.png' });
    // The utterance ends: its finished words replace the guess and go to the agent.
    await hear(app, { type: 'final', text: 'What I meant more is an overview of my card spend.' });
    await expect(heard).toHaveText('What I meant more is an overview of my card spend.');
    await expect(heard).not.toHaveClass(/is-partial/);
    await expect(page.locator('.chat-screen.is-agent .desk')).toContainText('What I meant more is an overview of my card spend.', { timeout: 15_000 });
    await layer.getByTestId('call-end').click();
  } finally {
    await closeApp(app);
  }
});

test('dictation writes the owner’s words into a chat’s field as they speak', async () => {
  const app = await launch({ AGENT_CANVAS_DEMO_LISTENER: '1' });
  try {
    const page = await app.firstWindow();
    await page.locator('article.card').first().click();
    const composer = page.locator('.chat-screen:not(.is-agent) .composer');
    const field = composer.locator('.cp-field');
    await field.fill('Also,');
    await composer.getByTestId('composer-dictate').click();
    await expect(composer.getByTestId('composer-dictate')).toHaveAttribute('aria-pressed', 'true');
    await hear(app, { type: 'partial', text: 'check the' });
    await expect(field).toHaveValue('Also, check the');
    await hear(app, { type: 'partial', text: 'check the failing tests' });
    await expect(field).toHaveValue('Also, check the failing tests');
    await hear(app, { type: 'final', text: 'Check the failing tests.' });
    await expect(field).toHaveValue('Also, Check the failing tests.');
    await composer.getByTestId('composer-dictate').click();
    await expect(composer.getByTestId('composer-dictate')).toHaveAttribute('aria-pressed', 'false');
  } finally {
    await closeApp(app);
  }
});

test('New session dictates an editable first message and starts with the transcript', async () => {
  const app = await launch({ AGENT_CANVAS_DEMO_LISTENER: '1' });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1100, 700));
    await page.locator('.navrail').getByRole('button', { name: /New session/ }).click();
    const dialog = page.getByRole('dialog', { name: 'New session' });
    const field = dialog.getByLabel('First message');
    const mic = dialog.getByRole('button', { name: 'Dictate', exact: true });
    await expect(mic).toBeEnabled();
    await expect(dialog.getByRole('button', { name: 'Send to orchestrator' })).toBeDisabled();
    await dialog.getByRole('radio', { name: 'Codex' }).click();
    if (process.env.AGENT_CANVAS_E2E_SHOTS) {
      await dialog.screenshot({ path: `${process.env.AGENT_CANVAS_E2E_SHOTS}/new-session.png` });
    }
    await field.fill('Please');
    await mic.click();
    await expect(dialog.getByRole('status')).toHaveText('Listening');
    await hear(app, { type: 'partial', text: 'review the' });
    await expect(field).toHaveValue('Please review the');
    await hear(app, { type: 'final', text: 'review the latest changes.' });
    await expect(field).toHaveValue('Please review the latest changes.');
    if (process.env.AGENT_CANVAS_E2E_SHOTS) {
      await dialog.screenshot({ path: `${process.env.AGENT_CANVAS_E2E_SHOTS}/dictating.png` });
    }
    await dialog.getByRole('button', { name: 'Stop dictating' }).click();
    await field.press('End');
    await field.pressSequentially(' Thanks.');
    await field.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.chat-screen .t-you')).toContainText('Please review the latest changes. Thanks.');
  } finally {
    await closeApp(app);
  }
});
