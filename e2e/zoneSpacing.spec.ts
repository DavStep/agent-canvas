import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { expect, test } from '@playwright/test';
import { ZONE_CONTENT_TOP } from '../shared/zoneSize.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, reducedMotion: 'reduce' });
test('zone header, section dividers and resize at board zoom levels', async ({ page }) => {
  const assets = 'web/dist/assets';
  const css = (await fs.readdir(assets)).find(file => /^index-.*\.css$/.test(file))!;
  const fixture = await build({ entryPoints: ['e2e/zoneSpacingFixture.tsx'], bundle: true, write: false,
    jsx: 'automatic', format: 'esm', loader: { '.png': 'dataurl', '.webp': 'dataurl', '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' } });
  await page.route('http://fixture.local/**', route => {
    const file = path.basename(new URL(route.request().url()).pathname);
    if (file === 'fixture.js') return route.fulfill({ contentType: 'text/javascript', body: fixture.outputFiles[0]!.text });
    if (file) return route.fulfill({ path: path.join(assets, file) });
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><link rel="stylesheet" href="/${css}"><div id="root"></div><script type="module" src="/fixture.js"></script>` });
  });
  await page.goto('http://fixture.local/');
  const zone = page.locator('.zone');
  await expect(zone.getByRole('button', { name: 'Run…' })).toBeVisible();
  await expect(zone.locator('.board-card-footer').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const shots = process.env.ZONE_SPACING_SHOTS;
  const resize = zone.getByRole('button', { name: 'Resize hold-the-wall zone' });
  const toolButtons = zone.locator('.zone-label button');

  async function check(scale: number) {
    await page.locator('.board').evaluate((el, k) => { el.style.transform = `scale(${k})`; }, scale);
    const frame = (await zone.boundingBox())!;
    const header = (await zone.locator('.zone-label').boundingBox())!;
    const rule = (await zone.locator('.zone-rule').boundingBox())!;
    const cards = (await zone.locator(':scope > .cards').boundingBox())!;
    expect((cards.y - frame.y) / scale).toBeCloseTo(ZONE_CONTENT_TOP, 1);
    expect((rule.y - header.y - header.height) / scale).toBeCloseTo(12, 1);
    expect((cards.y - rule.y - rule.height) / scale).toBeCloseTo(12, 1);
    const headings = zone.locator('.zone-band-title');
    await expect(headings).toHaveText(['Recent conversations']);
    const first = (await zone.locator('.card[data-card-id="orch"]').boundingBox())!;
    expect((first.y - rule.y - rule.height) / scale).toBeCloseTo(12, 1);
    const inner = (await headings.last().locator('.hatch').boundingBox())!;
    expect((inner.x + inner.width - rule.x - rule.width) / scale).toBeCloseTo(0, 1);
    const pattern = await zone.locator('.zone-rule').evaluate(el => getComputedStyle(el).backgroundImage);
    expect(pattern).toContain('repeating-linear-gradient');
    expect(rule.height / scale).toBeCloseTo(8, 1);
    for (const divider of await zone.locator('.hatch:not(.zone-rule)').all()) {
      await expect(divider).toHaveCSS('height', '4px');
      await expect(divider).toHaveCSS('background-image', pattern);
      expect((await divider.boundingBox())!.width).toBeGreaterThan(0);
    }
    for (const button of await toolButtons.all()) {
      const box = (await button.boundingBox())!;
      expect(Math.round(box.width / scale)).toBeGreaterThanOrEqual(24);
      expect(box.height / scale).toBeCloseTo(32, 1);
      expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
    }
    expect(await zone.locator('.zone-label .name').evaluate(el => el.clientWidth)).toBeGreaterThan(40);
  }

  await check(1);
  if (shots) await zone.screenshot({ path: path.join(shots, 'after.png') });
  await check(.65);
  await check(.4);
  await resize.press('ArrowLeft');
  await resize.press('ArrowLeft');
  await resize.press('ArrowLeft');
  await expect(zone).toHaveCSS('width', '264px');
  await check(.4);
  if (shots) await zone.screenshot({ path: path.join(shots, 'narrow-40-percent.png') });
  await check(.65);
  const grip = (await resize.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 166.4, grip.y + grip.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(zone).toHaveCSS('width', '520px');
  await check(.65);
  if (shots) await zone.screenshot({ path: path.join(shots, 'resized-65-percent.png') });
  await zone.getByRole('button', { name: '18 older' }).click();
  await expect(zone.locator('.zone-earlier-cards .card')).toHaveCount(18);
});
