// Card slots in the built demo app (hidden): cards stay where they are through state changes and
// new sessions, a zone tidies on demand with an undo, a drag puts a card in a slot that is kept,
// and idle sessions untouched for long fold into "Earlier" on start (web/src/canvas/cardSlots.ts).
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const launch = (): Promise<ElectronApplication> =>
  electron.launch({ args: ['dist-electron/main.js', '--demo'], env: { ...process.env, AGENT_CANVAS_HIDDEN: '1' } as Record<string, string> });

async function closeApp(app: ElectronApplication): Promise<void> {
  const proc = app.process();
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const closed = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
  proc.kill('SIGTERM');
  const deadline = setTimeout(() => proc.kill('SIGKILL'), 12_000);
  try { await closed; } finally { clearTimeout(deadline); }
}

const settled = (page: Page): Promise<void> => page.evaluate(async () => {
  const finite = document.getAnimations().filter((a) => a.playState !== 'paused' && Number.isFinite(a.effect?.getComputedTiming().endTime as number));
  await Promise.allSettled(finite.map((a) => a.finished));
});

/** Every session card's slot: its zone, its column, its place in the column and the column's x. */
const slotsOf = (page: Page): Promise<Record<string, string>> => page.evaluate(() => Object.fromEntries(
  [...document.querySelectorAll<HTMLElement>('.zone')].flatMap((zone) =>
    [...zone.querySelectorAll<HTMLElement>(':scope > .cards > .col')].flatMap((col, c) =>
      [...col.querySelectorAll<HTMLElement>(':scope > .card[data-card-id]:not(.project-chat-card)')].map((card, i) =>
        [card.dataset.cardId!, `${zone.dataset.zoneId} col ${c} row ${i} x ${card.offsetLeft}`]))),
));

const zone = (page: Page, name: string) => page.locator('.zone', { has: page.locator('.zone-label .name', { hasText: new RegExp(`^${name}$`) }) });

test('slots: a session changing state moves no card, and a new session lands without reshuffling', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await expect(page.locator('article.card')).toHaveCount(11);
    await settled(page);
    const before = await slotsOf(page);
    expect(Object.keys(before)).toHaveLength(11);

    // A finished reply is seen (needs you → idle), an approval is answered (needs you → working):
    // under the old sort both would have jumped; now every card keeps its slot.
    await expect(page.locator('[data-card-id="demo-purchases"]')).toHaveClass(/\bis-done\b/);
    await page.evaluate(() => window.canvas!.markSeen(['demo-purchases']));
    await expect(page.locator('[data-card-id="demo-purchases"]')).not.toHaveClass(/\bis-done\b/);
    await settled(page);
    expect(await slotsOf(page)).toEqual(before);
    // Still in place after a reload: the slots are saved in the layout.
    await page.reload();
    await expect(page.locator('article.card')).toHaveCount(11);
    await settled(page);
    expect(await slotsOf(page)).toEqual(before);

    // A new session in garden-sim: it takes a free slot; no card already there moves.
    await zone(page, 'garden-sim').getByRole('button', { name: 'New session in garden-sim' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('First message').fill('Check the slot model');
    await dialog.getByRole('button', { name: 'Start' }).click();
    await expect(dialog).toHaveCount(0);
    await page.locator('.chat-screen').getByRole('button', { name: 'Close chat' }).click();
    await expect(page.locator('article.card')).toHaveCount(12);
    await settled(page);
    const after = await slotsOf(page);
    const added = Object.keys(after).filter((id) => !(id in before));
    expect(added).toHaveLength(1);
    expect(after[added[0]!]).toMatch(/^folder:garden-sim /);
    for (const [id, slot] of Object.entries(before)) expect(after[id], id).toBe(slot);
    await page.screenshot({ path: 'e2e/shots/slots-new-session.png' });
  } finally {
    await closeApp(app);
  }
});

test('slots: Tidy orders a zone by recent activity and can be undone; a dragged card keeps its new slot', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await expect(page.locator('article.card')).toHaveCount(11);
    await settled(page);
    const before = await slotsOf(page);

    const garden = zone(page, 'garden-sim');
    await garden.getByRole('button', { name: 'Tidy garden-sim' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'garden-sim tidied' })).toBeVisible();
    await settled(page);
    const tidied = await slotsOf(page);
    // Most recent first, row by row: the approval asked 2 min ago leads, the 6-min-old work next.
    expect(tidied['demo-hostly']).toMatch(/col 0 row 0 /);
    expect(tidied['demo-reconnect']).toMatch(/col 1 row 0 /);
    expect(tidied).not.toEqual(before);
    // Other zones are untouched.
    for (const [id, slot] of Object.entries(before)) if (!slot.startsWith('folder:garden-sim ')) expect(tidied[id]).toBe(slot);
    await page.getByRole('status').getByRole('button', { name: /Undo/ }).click();
    await settled(page);
    expect(await slotsOf(page)).toEqual(before);

    // Drag the Codex card to the top of the zone's first column.
    const card = page.locator('[data-card-id="demo-codex"]');
    const top = (await garden.locator(':scope > .cards > .col').first().locator('article.card').first().boundingBox())!;
    const from = (await card.boundingBox())!;
    await page.mouse.move(from.x + 60, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + 30, { steps: 4 });
    await page.mouse.move(top.x + 60, top.y + 10, { steps: 10 });
    await page.mouse.up();
    await settled(page);
    const moved = await slotsOf(page);
    expect(moved['demo-codex']).toMatch(/^folder:garden-sim col 0 row 0 /);
    await page.reload();
    await expect(page.locator('article.card')).toHaveCount(11);
    await settled(page);
    expect((await slotsOf(page))['demo-codex']).toMatch(/^folder:garden-sim col 0 row 0 /);
  } finally {
    await closeApp(app);
  }
});

test('slots: the older row remembers each zone’s choice across reloads', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await expect(zone(page, 'garden-sim')).toBeVisible();
    // Fold after 12 hours: the Codex card (idle 20 h) and the progression one (22 h) qualify.
    await page.evaluate(() => localStorage.setItem('agent-canvas.card-slots', JSON.stringify({ autoTidy: false, foldAfterHours: 12 })));
    await page.reload();
    await expect(page.locator('article.card')).toHaveCount(9);
    const garden = zone(page, 'garden-sim');
    const fold = garden.locator('.zone-earlier-toggle');
    await expect(fold).toHaveText('1 older');
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await fold.click();
    await expect(garden.locator('.zone-earlier [data-card-id="demo-codex"]')).toBeVisible();
    await page.reload();
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
    await expect(zone(page, 'garden-dashboard').locator('.zone-earlier-toggle')).toHaveAttribute('aria-expanded', 'false');
    await fold.click();
    await page.reload();
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
  } finally {
    await closeApp(app);
  }
});

test('slots: the Needs you sidebar group opens a session and its card stays where it is', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await expect(page.locator('article.card')).toHaveCount(11);
    await settled(page);
    const before = await slotsOf(page);
    const needs = page.getByRole('complementary', { name: 'Session sidebar' }).getByRole('region', { name: 'Needs you' });
    await expect(needs.locator('.rail-row .cr')).toHaveCount(1);
    await needs.getByRole('button', { name: /Enable account deletion/ }).click();
    await expect(page.locator('.chat-screen .cs-heading h1')).toHaveText('Enable account deletion approvals on Hostly');
    await settled(page);
    expect(await slotsOf(page)).toEqual(before);
  } finally {
    await closeApp(app);
  }
});

for (const zoom of [0.53, 1.5]) test(`mixed zone: exact edges, orchestrator drag, card resize and reload at ${zoom}x`, async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: zoom > 1 ? 'reduce' : 'no-preference' });
    const id = 'folder:garden-dashboard';
    await expect(zone(page, 'garden-dashboard')).toBeVisible();
    await page.evaluate(async ({ id, zoom }) => {
      await window.canvas!.layoutOp({ type: 'moveZone', id, x: 8000, y: 8000 });
      await window.canvas!.layoutOp({ type: 'resizeZone', id, size: { width: 620, minHeight: 490 } });
      await window.canvas!.layoutOp({ type: 'addNote', note: { id: 'note:abcd1234', place: { zone: id, left: 0, col: 0, top: 0 },
        width: 248, height: 152, fixedSize: true, text: Array.from({ length: 15 }, (_, i) => `- [ ] Check ${i + 1}`).join('\n'), title: 'Release notes', hueIndex: 6 } });
      localStorage.setItem('agent-canvas:view', JSON.stringify({ x: 80 - 8000 * zoom, y: 42 - 8000 * zoom, k: zoom }));
    }, { id, zoom });
    await page.reload();
    const sidebar = page.getByRole('button', { name: 'Toggle Sessions sidebar' });
    if (await sidebar.getAttribute('aria-expanded') === 'true') await sidebar.click();
    const target = zone(page, 'garden-dashboard');
    const area = target.locator(':scope > .cards');
    const coordinator = target.locator('.project-chat-card').first();
    const note = target.locator('.board-note');
    await expect(note).toBeVisible();
    await expect.poll(() => coordinator.evaluate(el => el.getAnimations().filter(a => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime)).length)).toBe(0);
    const bounds = () => coordinator.evaluate(el => {
      const node = el as HTMLElement;
      return { left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight };
    });
    const start = (await coordinator.boundingBox())!;
    const origin = (await area.boundingBox())!;
    const grip = { x: 45 * zoom, y: 17 * zoom };
    await page.mouse.move(start.x + grip.x, start.y + grip.y);
    await page.mouse.down();
    const dest = { x: origin.x + 260 * zoom + grip.x, y: origin.y + grip.y + 2 * zoom };
    await page.mouse.move(dest.x, dest.y, { steps: 12 });
    const marker = target.locator('.board-item-slot');
    await expect(marker).toBeVisible();
    const landing = (await marker.boundingBox())!;
    expect(Math.abs(landing.x - dest.x + grip.x)).toBeLessThan(2);
    expect(Math.abs(landing.y - dest.y + grip.y)).toBeLessThan(2);
    await page.mouse.up();
    await expect.poll(() => coordinator.evaluate(el => el.getAnimations().filter(a => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime)).length)).toBe(0);
    let placed = await bounds();
    expect(Math.abs(placed.left - 260)).toBeLessThanOrEqual(2);
    expect(Math.abs(placed.top - 2)).toBeLessThanOrEqual(2);
    await expect(page.locator('.chat-screen')).toHaveCount(0);
    const handle = target.getByRole('button', { name: 'Resize Project orchestrator', exact: true });
    for (const [dx, dy] of [[70, 40], [-110, -18]] as const) {
      const before = placed;
      const r = (await handle.boundingBox())!;
      await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
      await page.mouse.down();
      await page.mouse.move(r.x + r.width / 2 + dx * zoom, r.y + r.height / 2 + dy * zoom, { steps: 8 });
      await page.mouse.up();
      placed = await bounds();
      expect([placed.left, placed.top]).toEqual([before.left, before.top]);
      expect(Math.abs(placed.width - before.width - dx)).toBeLessThanOrEqual(2);
      expect(Math.abs(placed.height - before.height - dy)).toBeLessThanOrEqual(2);
    }
    const r = (await handle.boundingBox())!;
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await page.mouse.down();
    await page.mouse.move(r.x + 35, r.y + 28, { steps: 4 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await bounds()).toEqual(placed);
    // Move the note using an off-centre grip. Check the painted target before release and
    // its saved rectangle afterward, then shrink it below the height of its contents.
    const noteHeader = (await note.locator('.bn-title').boundingBox())!;
    const snapshot = (await note.boundingBox())!;
    const nx = noteHeader.x + 10 * zoom, ny = noteHeader.y + noteHeader.height / 2;
    await page.mouse.move(nx, ny);
    await page.mouse.down();
    await page.mouse.move(nx + 7 * zoom, ny + 100 * zoom, { steps: 7 });
    await expect(marker).toBeVisible();
    const noteLanding = (await marker.boundingBox())!;
    expect(Math.abs(noteLanding.x - snapshot.x - 7 * zoom)).toBeLessThan(2);
    expect(Math.abs(noteLanding.y - snapshot.y - 100 * zoom)).toBeLessThan(2);
    await page.mouse.up();
    const noteGrip = (await note.locator('.bn-resize').boundingBox())!;
    const hx = noteGrip.x + noteGrip.width / 2, hy = noteGrip.y + noteGrip.height / 2;
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx - 48 * zoom, hy - 48 * zoom, { steps: 8 });
    await page.mouse.up();
    const noteBox = () => note.evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight, el.parentElement!.dataset.left, el.parentElement!.dataset.top]);
    const resizedNote = await noteBox();
    expect(Math.abs(Number(resizedNote[0]) - 200)).toBeLessThanOrEqual(2);
    expect(Math.abs(Number(resizedNote[1]) - 104)).toBeLessThanOrEqual(2);
    expect(await note.locator('.bn-content').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    await page.reload();
    await expect.poll(bounds).toEqual(placed);
    await expect.poll(noteBox).toEqual(resizedNote);
    await handle.press('ArrowRight');
    await expect.poll(async () => (await bounds()).width).toBe(placed.width + 16);
    if (process.env.BOARD_GEOMETRY_SHOTS) {
      await page.screenshot({ path: `${process.env.BOARD_GEOMETRY_SHOTS}/mixed-zone-${zoom}.png`, scale: 'css' });
    }
    await coordinator.click();
    await expect(page.locator('.chat-screen')).toBeVisible();
  } finally { await closeApp(app); }
});

test('a zone can group its chats, keep both section headings clear, and return to its saved layout', async () => {
  const app = await launch();
  try {
    const page = await app.firstWindow();
    const garden = zone(page, 'garden-sim');
    const edit = garden.getByRole('button', { name: 'Edit garden-sim zone' });
    await expect(garden.locator('article.card').first()).toBeVisible();
    const positions = () => garden.locator(':scope > .cards .card').evaluateAll(cards =>
      Object.fromEntries(cards.map(card => [card.getAttribute('data-card-id'), [(card as HTMLElement).offsetLeft, (card as HTMLElement).offsetTop]])));
    await settled(page);
    const before = await positions();
    await edit.click();
    await page.getByRole('button', { name: 'Group cards into sections' }).click();
    const headers = garden.locator('[data-section]');
    await expect(headers).toHaveText(['Priority', 'Recent conversations']);
    await page.reload();
    await expect(headers).toHaveCount(2);
    const clear = () => garden.locator(':scope > .cards').evaluate(area => {
      const cards = [...area.querySelectorAll('.card')].map(el => el.getBoundingClientRect());
      return [...area.querySelectorAll('[data-section]')].every(el => {
        const h = el.getBoundingClientRect();
        return cards.every(c => c.right <= h.left || c.left >= h.right || c.bottom <= h.top || c.top >= h.bottom);
      });
    });
    await settled(page);
    expect(await clear()).toBe(true);
    await edit.click();
    await page.getByRole('button', { name: 'Use manual card positions' }).click();
    await expect(headers).toHaveCount(0);
    await expect.poll(positions).toEqual(before);
  } finally { await closeApp(app); }
});
