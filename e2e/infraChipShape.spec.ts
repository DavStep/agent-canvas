import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { expect, test, type Locator } from '@playwright/test';

// Exercise the real card and the built stylesheet in a browser without an Electron profile.
test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined });

async function expectPill(card: Locator) {
  await expect(card).toHaveCSS('width', '172px');
  await expect(card).toHaveCSS('height', '44px');
  await expect(card).toHaveCSS('border-radius', '22px');
  await expect(card).toHaveCSS('border-width', '1px');
  // A nine-slice border image ignores border-radius even when computed geometry is correct.
  await expect(card).toHaveCSS('border-image-source', 'none');
  await expect(card).toHaveCSS('scale', 'none');
}

test('infra pills keep their painted shape through pointer, focus and selection changes', async ({ page }) => {
  const assets = 'web/dist/assets';
  const css = (await fs.readdir(assets)).find(file => /^index-.*\.css$/.test(file))!;
  const fixture = await build({ entryPoints: ['e2e/infraChipShapeFixture.tsx'], bundle: true, write: false,
    jsx: 'automatic', format: 'esm', loader: { '.png': 'dataurl', '.webp': 'dataurl', '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' } });
  await page.route('http://fixture.local/**', route => {
    const file = path.basename(new URL(route.request().url()).pathname);
    if (file === 'fixture.js') return route.fulfill({ contentType: 'text/javascript', body: fixture.outputFiles[0]!.text });
    if (file) return route.fulfill({ path: path.join(assets, file) });
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><link rel="stylesheet" href="/${css}"><div id="root"></div><script type="module" src="/fixture.js"></script>` });
  });
  await page.goto('http://fixture.local/');
  const release = page.locator('[data-card-id="release"]');
  const evidence = process.env.AGENT_CANVAS_ARTIFACTS && path.join(process.env.AGENT_CANVAS_ARTIFACTS, 'inbox/infra-chip-shape');
  const shot = async (name: string) => {
    if (evidence) await page.locator('.zone').screenshot({ path: path.join(evidence, name), animations: 'disabled' });
  };
  await expect(release).toContainText('Released v0.1.7');
  await expect(page.locator('.infra-chip')).toHaveCount(3);
  await expect(page.getByText('Approval requested')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry step: Check' })).toBeVisible();
  await expect(page.locator('[data-card-id="tests"] .infra-state .is-interrupted')).toBeVisible();
  for (const chip of await page.locator('.infra-chip').all()) await expectPill(chip);
  await shot('resting.png');
  await release.hover();
  await expectPill(release);
  await expect(release).toHaveCSS('background-color', 'rgb(43, 43, 43)');
  await shot('hover.png');
  await page.mouse.down();
  await expectPill(release);
  await page.mouse.up();
  await expect(release).toHaveAttribute('aria-current', 'true');
  await page.mouse.move(0, 0);
  await expectPill(release);
  await expect(release).toHaveCSS('background-color', 'rgb(50, 50, 50)');
  await shot('selected.png');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(release).toBeFocused();
  expect(await release.evaluate(el => el.matches(':focus-visible'))).toBe(true);
  await expectPill(release);
  await shot('focused.png');
  await page.locator('main').evaluate(el => { el.style.transformOrigin = '0 0'; el.style.transform = 'scale(1.25)'; });
  const zoomed = await release.boundingBox();
  expect(zoomed).toMatchObject({ width: 215, height: 55 });
  await release.hover();
  expect(await release.boundingBox()).toEqual(zoomed);
  await page.locator('main').evaluate(el => el.removeAttribute('data-glass-zones'));
  await expectPill(release);
  await page.emulateMedia({ forcedColors: 'active' });
  await expectPill(release);
  await expect(release).toHaveCSS('outline-style', 'solid');
});
