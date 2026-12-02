import { expect, test } from '@playwright/test';
import path from 'node:path';
import type { LayoutOp } from '../shared/types.ts';
import { demoSnapshot } from '../server/demo.ts';
import { pickDropdown } from './dropdown.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

test('arrange gathers the measured zones, persists, and both undo controls restore their coordinates', async ({ page }) => {
  const snapshot = demoSnapshot(Date.now());
  const origins = [[-350, 650], [1250, 100], [-500, -400], [1450, -440]];
  snapshot.layout.zones.forEach((z, i) => { [z.x, z.y] = origins[i]! as [number, number]; });
  snapshot.layout.zones[1]!.size = { width: 555, minHeight: 300 };
  snapshot.layout.notes = [{ id: 'note:1212abcd', title: 'Launch notes', text: 'Review after the build.',
    hueIndex: 6, width: 230, height: 105, place: { zone: null, x: -320, y: 75 } }];
  const positions = () => page.evaluate(() => JSON.parse(localStorage.getItem('test-zones')!).map(
    (z: { id: string; x: number; y: number }) => [z.id, z.x, z.y]));
  await page.addInitScript(s => {
    const saved = localStorage.getItem('test-zones');
    if (saved) s.layout.zones = JSON.parse(saved);
    localStorage.setItem('test-zones', JSON.stringify(s.layout.zones));
    let publish: (value: typeof s) => void = () => {};
    Object.defineProperty(window, 'canvas', { value: {
      onSnapshot: (cb: typeof publish) => { publish = cb; queueMicrotask(() => cb(structuredClone(s))); return () => {}; },
      layoutOp: async (op: LayoutOp) => {
        if (op.type !== 'moveZone') throw new Error('Arrange should only move zones');
        const zone = s.layout.zones.find(z => z.id === op.id)!;
        Object.assign(zone, { x: op.x, y: op.y });
        localStorage.setItem('test-zones', JSON.stringify(s.layout.zones));
        publish(structuredClone(s));
      },
      onOpenSession: () => () => {}, projectChat: async () => null, onAccountsChanged: () => () => {},
      accounts: async () => { throw new Error('Offline fixture'); },
      permissions: async () => ({ notifications: 'on' }), onPreview: () => () => {}, onPreviewZoom: () => () => {},
    } });
  }, snapshot);
  await page.route('http://board.test/**', route => route.fulfill({
    path: path.join('web/dist', new URL(route.request().url()).pathname.slice(1) || 'index.html'),
  }));
  const capture = async (name: string) => {
    if (process.env.ARRANGE_ZONE_SHOTS) {
      await page.waitForTimeout(650); // let the viewport and moving frames settle
      await page.screenshot({ path: path.join(process.env.ARRANGE_ZONE_SHOTS, name) });
    }
  };
  await page.goto('http://board.test/');
  const zones = page.locator('.zone');
  await expect(zones).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);
  await page.getByTitle('Fit all zones (F)').click();
  const inside = () => zones.evaluateAll(nodes => nodes.map(n => {
    const el = n as HTMLElement;
    return { id: el.dataset.zoneId, w: el.offsetWidth, h: el.offsetHeight,
      cards: Array.from(el.querySelectorAll<HTMLElement>('[data-card-id]'), c => [c.dataset.cardId, c.offsetLeft, c.offsetTop]),
      older: el.querySelector('.zone-earlier-toggle')?.getAttribute('aria-expanded') };
  }));
  const before = await positions(), contents = await inside();
  await capture('01-scattered.png');
  const arrange = page.getByRole('button', { name: 'Arrange zones' });
  await arrange.click();
  const toast = page.locator('.undo-toast');
  await expect(toast).toContainText('Zones arranged');
  const after = await positions();
  expect(after).not.toEqual(before);
  expect(after).toContainEqual(['folder:garden-sim', 0, 0]);
  expect(await inside()).toEqual(contents);
  await capture('02-arranged.png');
  await toast.getByRole('button', { name: /Undo/ }).click();
  await expect.poll(positions).toEqual(before);
  await capture('03-undo.png');
  await arrange.click();
  await expect.poll(positions).toEqual(after);
  await page.keyboard.press('Meta+z');
  await expect.poll(positions).toEqual(before);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await arrange.click();
  await expect.poll(positions).toEqual(after);
  // Use the painted frames so this also covers the theme token, the command and the board scale.
  const clearances = await zones.evaluateAll(nodes => {
    const zoom = new DOMMatrix(getComputedStyle(document.querySelector('.board')!).transform).a;
    const frames = nodes.map(node => node.getBoundingClientRect());
    return frames.flatMap((a, index) => frames.slice(index + 1).map(b =>
      Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom) / zoom));
  });
  expect(clearances).toHaveLength(6);
  expect(Math.min(...clearances)).toBeCloseTo(64, 2);
  await page.reload();
  await expect(zones).toHaveCount(4);
  expect(await positions()).toEqual(after);
  await arrange.click();
  await expect(toast).toHaveCount(0);
  await pickDropdown(page.getByRole('combobox', { name: 'Board zone' }), 'folder:garden-sim');
  await expect(arrange).toHaveCount(0);
});
