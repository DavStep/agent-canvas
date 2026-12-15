import { expect, it } from 'vitest';
import { chromium } from 'playwright-core';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import { runFrameSite } from '../../../fixtures/project-run/site.ts';

it.skipIf(!testBrowserReady())('reflows, locks, rotates and moves a live Run page between zone slots, free board and dock', async () => {
  const site = await runFrameSite();
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport:{ width:1400,height:960 }, reducedMotion:'reduce' });
    page.setDefaultTimeout(3500);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    const open = () => page.getByRole('button',{name:'Run Trail log',exact:true}).click();
    const doc = page.frameLocator('.run-guest-shell').frameLocator('iframe');
    const dims = () => doc.locator('.view').innerText();
    const panel = page.locator('.run-device-panel');
    const grip = page.getByRole('button',{name:'Resize preview',exact:true});
    await page.goto(site.url + '/?phone'); await open();
    await expect.poll(dims).toBe('390 × 844 CSS px');
    // The embedding surface shares the card’s transform and its one-pixel rim.
    await expect.poll(async () => {
      const guest = (await page.locator('.run-guest-shell').boundingBox())!;
      const card = (await panel.boundingBox())!;
      return [guest.x - card.x, card.x + card.width - guest.x - guest.width,
        card.y + card.height - guest.y - guest.height];
    }).toEqual([1, 1, 1]);
    await doc.getByText('Save view').click();
    const mute = panel.getByRole('button', { name: 'Mute preview audio', exact: true });
    const unmute = panel.getByRole('button', { name: 'Unmute preview audio', exact: true });
    const guestPage = page.frameLocator('.run-guest-shell').locator('iframe');
    expect(await mute.getAttribute('aria-pressed')).toBe('false');
    await mute.click();
    await expect.poll(() => guestPage.getAttribute('data-muted')).toBe('true');
    expect(await unmute.getAttribute('aria-pressed')).toBe('true');
    expect(await unmute.getAttribute('title')).toBe('Unmute preview audio');
    await unmute.press('Space');
    await expect.poll(() => guestPage.getAttribute('data-muted')).toBe('false');
    const toolbar = panel.locator('.run-device-tools');
    expect(await toolbar.evaluate(el => el.firstElementChild!.getBoundingClientRect().y === el.lastElementChild!.getBoundingClientRect().y)).toBe(true);
    const details = page.getByRole('button', { name: 'Run details and actions' });
    await panel.getByText('Attached', { exact:true }).waitFor();
    await details.press('ArrowDown');
    const menu = page.getByRole('menu', { name: 'Run details and actions' });
    await menu.getByRole('menuitem', { name: 'Edit run setup…' }).waitFor();
    expect(await menu.getByRole('menuitem').allTextContents()).toEqual(['Edit run setup…']);
    await menu.getByText('npm run dev', { exact:true }).waitFor();
    expect(await doc.getByText('Saved', { exact:true }).isVisible()).toBe(true);
    await page.keyboard.press('Escape');
    await doc.getByText('Saved', { exact:true }).hover();
    expect(await details.evaluate(el => el === document.activeElement)).toBe(true);
    const transform = await page.locator('.board').getAttribute('style');
    await page.mouse.wheel(0,200);
    await expect.poll(() => doc.locator('html').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    expect(await page.locator('.board').getAttribute('style')).toBe(transform);
    await grip.press('ArrowRight');
    await expect.poll(dims).not.toBe('390 × 844 CSS px');
    const afterKey = await dims();
    const corner = (await grip.boundingBox())!;
    await page.mouse.move(corner.x + 6, corner.y + 6);
    await page.mouse.down();
    await page.mouse.move(corner.x + 92, corner.y + 30, { steps: 6 });
    await page.mouse.up();
    await expect.poll(dims).not.toBe(afterKey);
    const handle = page.getByRole('button', { name: 'Resize from bottom-right corner' });
    const bounds = (await handle.boundingBox())!;
    const right = bounds.x + bounds.width, bottom = bounds.y + bounds.height;
    const game = doc.locator('body');
    await game.evaluate(el => el.addEventListener('pointerdown', () => el.dataset.cornerClick = 'yes', { once: true }));
    // The unpainted half of the handle's bounding box still belongs to the game.
    await page.mouse.click(right - bounds.width * .75, bottom - bounds.height * .75);
    expect(await game.getAttribute('data-corner-click')).toBe('yes');
    const beforeCorner = await dims();
    const cornerIsOutside = await handle.evaluate(el => {
      const { right, bottom } = el.getBoundingClientRect();
      return !el.closest('.run-device-panel')!.contains(document.elementFromPoint(right - 1, bottom - 1));
    });
    expect(cornerIsOutside).toBe(true);
    await page.mouse.move(right - 8, bottom - 8);
    await page.mouse.down();
    await page.mouse.move(right + 27, bottom + 17, { steps: 6 });
    const gameReceivesPointer = () => page.locator('.run-guest-shell').evaluate(el => {
      const rect = el.getBoundingClientRect();
      return document.elementFromPoint(rect.x + 16, rect.y + 16) === el;
    });
    await expect.poll(gameReceivesPointer).toBe(false);
    await page.mouse.up();
    await expect.poll(gameReceivesPointer).toBe(true);
    await expect.poll(dims).not.toBe(beforeCorner);
    const afterCorner = await dims();
    await handle.press('ArrowLeft');
    await expect.poll(dims).not.toBe(afterCorner);
    expect(await game.getAttribute('data-corner-click')).toBe('yes');
    expect(await doc.getByText('Saved', { exact: true }).isVisible()).toBe(true);
    const responsive = await page.evaluate(() => {
      const { viewport } = JSON.parse(localStorage.getItem('agent-canvas:run-frame:' + JSON.stringify(['/fixture','trail']))!);
      return viewport.width + ' × ' + viewport.height + ' CSS px';
    });
    await expect.poll(dims).toBe(responsive);
    await page.getByRole('button',{name:'Hide run result'}).click(); await open();
    await expect.poll(dims).toBe(responsive);
    await page.getByRole('combobox',{name:'Preview device'}).click();
    await page.getByRole('option',{name:/Tablet/}).click();
    await expect.poll(dims).toBe('768 × 1024 CSS px');
    const before = (await panel.boundingBox())!;
    await grip.press('ArrowRight');
    expect((await panel.boundingBox())!.width).toBeGreaterThan(before.width);
    expect(await dims()).toBe('768 × 1024 CSS px');
    await page.getByRole('button',{name:'Rotate viewport'}).click();
    await expect.poll(dims).toBe('1024 × 768 CSS px');
    await page.getByRole('combobox',{name:'Preview zoom'}).click();
    await page.getByRole('option',{name:'100%',exact:true}).click();
    expect(await page.locator('.pv-frame').evaluate(el=>el.clientWidth)).toBe(1024);
    await page.getByRole('button',{name:'Open in browser'}).click();
    expect(await page.locator('body').getAttribute('data-opened')).toBe(site.url+'/trail');
    await doc.getByText('Save view').click();
    const move = async (x:number,y:number) => {
      const b = (await panel.boundingBox())!;
      await page.mouse.move(b.x+22,b.y+13);
      await page.mouse.down(); await page.mouse.move(x,y,{steps:12}); await page.mouse.up();
    };
    await mute.click();
    await move(960,270);
    await page.locator('.board > .run-device-panel').waitFor();
    await move(180,125);
    await page.locator('.zone .board-item-tile .run-device-panel').waitFor();
    await move(135,160);
    await page.locator('.board-item-tile .run-device-panel').waitFor();
    await move(1391,270);
    await page.locator('.side-panel.is-right.run-device-panel').waitFor();
    await doc.getByText('Saved',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Return to zone'}).click();
    await page.locator('.zone .board-item-tile .run-device-panel').waitFor();
    await page.getByRole('button',{name:'Reload preview'}).click();
    await doc.getByText('Save view').waitFor();
    expect(await guestPage.getAttribute('data-muted')).toBe('true');
    await unmute.click();
    expect(await guestPage.getAttribute('data-muted')).toBe('false');
    await page.goto(site.url + '/'); await page.getByRole('button',{name:'Run Build history',exact:true}).click();
    await expect.poll(dims).toBe('1280 × 800 CSS px');
    await page.locator('.board').evaluate(el=>{(el as HTMLElement).style.transform='scale(.3)';});
    await expect.poll(() => page.locator('body').getAttribute('data-guest-active')).toBe('false');
    await page.locator('.board').evaluate(el=>{(el as HTMLElement).style.transform='translate(0,0) scale(1)';});
    await expect.poll(() => page.locator('body').getAttribute('data-guest-active')).toBe('true');
    await page.locator('.board').evaluate(el=>{(el as HTMLElement).style.transform='translate(3000px,0)';});
    await expect.poll(() => page.locator('body').getAttribute('data-guest-active')).toBe('false');
    expect(errors).toEqual([]);
  } finally { await browser.close(); site.close(); }
},30000);


it.skipIf(!testBrowserReady())('continues a board wheel burst across the live game and returns the next gesture to the game', async () => {
  const site = await runFrameSite();
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 960 } });
    await page.addInitScript(() => localStorage.setItem('agent-canvas:view', JSON.stringify({ x: 150, y: 20, k: 0.83 })));
    await page.goto(site.url + '/?phone');
    await page.getByRole('button', { name: 'Run Trail log' }).click();
    const game = page.frameLocator('.run-guest-shell').frameLocator('iframe');
    await game.getByText('Save view').click();
    const board = page.locator('.board');
    const pose = () => board.evaluate(el => {
      const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      return [m.e, m.f];
    });
    const saved = () => page.evaluate(() => {
      const { x, y } = JSON.parse(localStorage.getItem('agent-canvas:view')!);
      return [x, y];
    });
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const rect = (await page.locator('.run-guest-shell').boundingBox())!;
      const x = dx > 0 ? Math.floor(rect.x) - 8 : dx < 0 ? Math.ceil(rect.x + rect.width) + 8 : rect.x + rect.width / 2;
      const y = dy > 0 ? Math.floor(rect.y) - 8 : dy < 0 ? Math.ceil(rect.y + rect.height) + 8 : rect.y + rect.height / 2;
      const [startX, startY] = await pose();
      await page.mouse.move(x, y);
      for (const step of [12, 24, 32, -20, -8]) {
        await page.mouse.wheel(dx * step, dy * step);
        await page.waitForTimeout(32);
      }
      const end = [startX! - dx * 40, startY! - dy * 40];
      await expect.poll(pose).toEqual(end);
      if (dx === 1) {
        // A press during the still-active burst is native game input immediately.
        await game.locator('html').evaluate(el => el.addEventListener('pointerdown', e => {
          if (e.isTrusted) el.setAttribute('data-pressed', '');
        }, { once: true }));
        await page.mouse.down();
        await page.mouse.up();
        expect(await game.locator('html').getAttribute('data-pressed')).toBe('');
        await page.mouse.wheel(0, 80);
        await expect.poll(() => game.locator('html').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
        await game.locator('html').evaluate(el => { el.scrollTop = 0; });
      }
      await expect.poll(saved).toEqual(end);
    }
    const settled = await pose();
    await page.mouse.wheel(0, 120);
    await expect.poll(() => game.locator('html').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    expect(await pose()).toEqual(settled);
    await expect.poll(() => game.getByText('Saved', { exact: true }).isVisible()).toBe(true);
  } finally { await browser.close(); site.close(); }
});

it.skipIf(!testBrowserReady())('moves a live Run outside the focused grid, returns to overview and restores the placement', async () => {
  const site = await runFrameSite();
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(3500);
    await page.goto(site.url + '/?phone');
    const toggle = page.getByText('Toggle focus');
    await toggle.click();
    const open = () => page.getByRole('button', { name: 'Run Trail log', exact: true }).click();
    await open();
    const doc = page.frameLocator('.run-guest-shell').frameLocator('iframe');
    await doc.getByText('Save view').click();
    const panel = page.locator('.run-device-panel');
    const grid = page.locator('.zone > .cards');
    const move = async (x: number, y: number) => {
      const b = (await panel.boundingBox())!;
      const origin = (await grid.boundingBox())!;
      await page.mouse.move(b.x + 22, b.y + 13);
      await page.mouse.down();
      await page.mouse.move(origin.x + x + 22, origin.y + y + 13, { steps: 8 });
      await page.mouse.up();
    };
    const position = async () => {
      const g = (await grid.boundingBox())!, p = (await panel.boundingBox())!;
      return [Math.round(p.x - g.x), Math.round(p.y - g.y)];
    };
    await move(-350, -110);
    await expect.poll(position).toEqual([-350, -110]);
    const size = await grid.boundingBox();
    await toggle.click();
    await expect.poll(position).toEqual([0, 0]);
    await toggle.click();
    await expect.poll(position).toEqual([-350, -110]);
    await move(600, 30);
    await expect.poll(position).toEqual([600, 30]);
    expect(await grid.boundingBox()).toEqual(size);
    expect(await doc.getByText('Saved', { exact: true }).isVisible()).toBe(true);
    await page.getByRole('button', { name: 'Hide run result' }).click();
    await open();
    await expect.poll(position).toEqual([600, 30]);
    await move(12, 10);
    await expect.poll(position).toEqual([12, 10]);
    expect((await grid.boundingBox())!.height).toBeGreaterThan(size!.height);
  } finally { await browser.close(); site.close(); }
}, 20000);
