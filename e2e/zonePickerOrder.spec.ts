import { chromium, expect, test, type Locator } from '@playwright/test';
import path from 'node:path';
import { demoSnapshot } from '../server/demo.ts';
import { loadFixture } from './boardFixture.ts';
import type { ZoneIcon } from '../shared/zoneAppearance.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1200, height: 760 } });

test('project rows can move without selecting or rearranging the board', async ({ page }) => {
  const s = demoSnapshot(Date.now());
  const names = ['Garden dashboard', 'Garden tools', 'Canvas studio', 'Field notes', 'Clay workshop', 'Garden maps',
    'Atlas', 'Forge', 'Sandbox', 'Wall planner', ...Array.from({ length: 16 }, (_, i) => 'Archive ' + (i + 1))];
  const icons: ZoneIcon[] = ['terminal', 'bolt', 'code', 'gamepad', 'star', 'layers'];
  const ids = names.map((_, i) => 'custom:' + (1000 + i).toString(16).padStart(8, '0'));
  s.layout.zones = names.map((name, i) => ({ name, id: ids[i]!, kind: 'custom', folder: null,
    x: i % 4 * 520, y: Math.floor(i / 4) * 440, hueIndex: i % 6, icon: icons[i % icons.length] }));
  s.layout.assignments = Object.fromEntries(s.sessions.map((session, i) => [session.id, ids[i % 8]!]));
  await loadFixture(page, s, true);
  await page.goto('http://board.test/');
  const trigger = page.getByRole('combobox', { name: 'Board zone' });
  const list = page.getByRole('listbox', { name: 'Board zone' });
  const search = page.getByRole('searchbox', { name: 'Filter zones…' });
  const row = (i: number) => list.locator(`button[value="${ids[i]}"]`);
  const panel = list.locator('..');
  const order = (box = list) => box.getByRole('option').evaluateAll(rows => rows.map(row => (row as HTMLButtonElement).value));
  const geometry = () => page.locator('.zone').evaluateAll(zones => zones.map(zone => [zone.getAttribute('data-zone-id'), (zone as HTMLElement).style.translate]));
  const shot = async (name: string) => {
    if (process.env.ZONE_ORDER_SHOTS) await page.screenshot({ path: path.join(process.env.ZONE_ORDER_SHOTS, name + '.png'), animations: 'disabled' });
  };
  const at = async (item: Locator, fraction: number) => {
    const box = (await item.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height * fraction };
  };
  const start = async (item: Locator) => {
    const p = await at(item, 0.5);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 10, p.y, { steps: 4 });
  };
  const over = async (item: Locator, fraction: number) => {
    const p = await at(item, fraction);
    await page.mouse.move(p.x, p.y, { steps: 6 });
    await page.mouse.move(p.x + 1, p.y);
  };

  await trigger.click();
  await expect(search).toBeFocused();
  await expect.poll(order).toEqual(['', ...ids]);
  const frame = await geometry();
  await expect(list.getByRole('option').first()).not.toHaveAttribute('draggable', 'true');
  await shot('before');
  await start(row(4));
  await over(row(1), 0.2);
  await expect(row(1)).toHaveAttribute('data-insert', 'before');
  await shot('drop-position');
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-update')));
  await page.mouse.up();
  const sequence = [...ids];
  sequence.splice(4, 1); sequence.splice(1, 0, ids[4]!);
  await expect.poll(order).toEqual(['', ...sequence]);
  await expect(trigger).toHaveAttribute('value', '');
  await shot('after');

  await start(row(0));
  await over(row(2), 0.8);
  await expect(row(2)).toHaveAttribute('data-insert', 'after');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(order).toEqual(['', ...sequence]);
  await expect(trigger).toHaveAttribute('value', '');

  await search.fill('garden');
  await start(row(0));
  await over(row(5), 0.8);
  await page.mouse.up();
  await expect.poll(order).toEqual([ids[1], ids[5], ids[0]]);
  await row(0).focus();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(row(0)).toBeFocused();
  await expect.poll(order).toEqual([ids[1], ids[0], ids[5]]);
  await search.fill('');
  sequence[0] = ids[1]!; sequence[2] = ids[0]!;
  await expect.poll(order).toEqual(['', ...sequence]);
  expect(await geometry()).toEqual(frame);

  // Hold a row against the scroll edge until a previously offscreen destination is reachable.
  await start(row(1));
  const edge = (await panel.boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height - 9, { steps: 8 });
  await expect.poll(() => panel.evaluate(el => el.scrollTop), { timeout: 6000 }).toBeGreaterThan(450);
  const last = ids.length - 1;
  await expect.poll(async () => (await row(last).boundingBox())!.y).toBeLessThan(edge.y + edge.height - 18);
  await over(row(last), 0.8);
  await page.mouse.up();
  sequence.push(sequence.shift()!);
  await expect.poll(order).toEqual(['', ...sequence]);
  await expect(trigger).toHaveAttribute('value', '');
  await row(1).click();
  await expect(trigger).toHaveAttribute('value', ids[1]!);
  await expect(list).toBeHidden();

  await page.reload();
  const rail = page.getByRole('combobox', { name: 'Filter by zone' });
  await expect(rail).toHaveAttribute('value', ids[1]!);
  await rail.click();
  const railList = page.getByRole('listbox', { name: 'Filter by zone' });
  await expect.poll(() => order(railList)).toEqual(['', ...sequence]);
  await page.evaluate(async ([renamed, removed]) => {
    await window.canvas!.layoutOp({ type: 'renameZone', id: renamed!, name: 'Renamed studio' });
    await window.canvas!.layoutOp({ type: 'deleteZone', id: removed! });
    await window.canvas!.layoutOp({ type: 'createZone', name: 'New studio' });
  }, [ids[2], ids[15]]);
  await expect(railList.locator(`[value="${ids[2]}"]`)).toContainText('Renamed studio');
  await expect(railList.getByRole('option').last()).toContainText('New studio');
  const finalOrder = await order(railList);
  expect(finalOrder.slice(0, -1)).toEqual(['', ...sequence.filter(id => id !== ids[15])]);

  // A drop outside both the list and its scroll container cannot select or move a row.
  await start(railList.getByRole('option').nth(1));
  await page.mouse.move(1100, 700, { steps: 8 });
  await page.mouse.up();
  await expect(rail).toHaveAttribute('value', ids[1]!);
  if (await railList.isHidden()) await rail.click();
  await expect.poll(() => order(railList)).toEqual(finalOrder);
});

test('a new browser process restores picker order from its profile', async ({}, info) => {
  const profile = info.outputPath('profile');
  const snapshot = demoSnapshot(Date.now());
  let expected: string[] = [];
  for (const firstLaunch of [true, false]) {
    const context = await chromium.launchPersistentContext(profile, { channel: process.platform === 'darwin' ? 'chrome' : undefined });
    try {
      const page = context.pages()[0]!;
      await loadFixture(page, snapshot);
      await page.goto('http://board.test/');
      await page.getByRole('combobox', { name: 'Board zone' }).click();
      const list = page.getByRole('listbox', { name: 'Board zone' });
      const options = list.getByRole('option');
      const order = () => options.evaluateAll(nodes => nodes.map(node => (node as HTMLButtonElement).value));
      await expect(options.nth(2)).toBeVisible();
      if (firstLaunch) {
        expected = await order();
        [expected[1], expected[2]] = [expected[2]!, expected[1]!];
        await options.nth(2).press('Alt+ArrowUp');
      }
      await expect.poll(order).toEqual(expected);
    } finally { await context.close(); }
  }
});
