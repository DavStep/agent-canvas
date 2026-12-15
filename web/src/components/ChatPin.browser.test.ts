// The pre-pin header and b7f40fa's shared state plate, measured with the renderer's CSS.
import path from 'node:path';
import { createElement as h, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { chromium } from 'playwright-core';
import { expect, it } from 'vitest';
import { chromiumLaunchOptions } from '../../../server/browser/driver.ts';
import { BrowserInstaller } from '../../../server/browser/install.ts';
import { TEST_BROWSER_DIR, testBrowserReady } from '../../../server/browser/testBrowser.ts';
import { Rail } from '../chat/Rail.tsx';
import { session } from '../testSession.ts';
import { Card } from './Card.tsx';
import { AttentionMark } from './ChatPin.tsx';
import { BoardTotal } from './BoardShell.tsx';

it.skipIf(!testBrowserReady())('keeps the shared plate and pre-pin header geometry for both pin states at board zoom', async () => {
  const chat = session({ id: 'portal', name: 'Portal opening animation', provider: 'codex', state: 'working' });
  const states = ['working', 'needs_you', 'idle'] as const;
  const cardProps = { selected: false, now: 0, onSelect() {} };
  const markup = renderToStaticMarkup(h(Fragment, null,
    h('div', { id: 'board' }, [false, true].map(pinned => h('div', { key: String(pinned) },
      ...states.map(state => h(Card, { key: state, ...cardProps, session: { ...chat, state }, conversation: { pinned } })),
      h(Card, { ...cardProps, session: chat, conversation: { pinned }, style: { width: 174, height: 100, overflow: 'auto' } })))),
    h('div', { className: 'board-sessions' }, h(Rail, { sessions: [chat], layout: { version: 1, zones: [], assignments: {} },
      currentId: '', now: 0, onOpen() {}, onNewSession() {} })),
    h(BoardTotal, { state: 'working', n: 1, label: 'working' }),
  ));
  const executable = await new BrowserInstaller({ dir: TEST_BROWSER_DIR, canDownload: false }).installed('chromium');
  const browser = await chromium.launch(chromiumLaunchOptions(executable!));
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    await page.setContent(markup);
    for (const file of ['theme.css', 'app.css', 'chat/chat.css', 'components/boardShell.css', 'micro/micro.css', 'motion.css']) {
      await page.addStyleTag({ path: path.resolve(import.meta.dirname, '..', file) });
    }
    // The server snapshot omits local preferences. Add the real marker to both
    // pin states and compare against the same cards and narrow row before marking.
    const stable = await page.evaluate(mark => {
      document.querySelector<HTMLElement>('.board-sessions')!.style.width = '192px';
      const row = document.querySelector('.rail-row')!;
      const sizes = () => [...document.querySelectorAll('.card, .rail-row, .rail-row .body, .rail-row .age')]
        .map(el => el.getBoundingClientRect().toJSON());
      const before = sizes();
      document.querySelectorAll('.card').forEach(card => card.insertAdjacentHTML('afterbegin', mark));
      row.querySelector('.rail-marks')!.insertAdjacentHTML('afterbegin', mark);
      const icon = row.querySelector('.attention-mark svg')!.getBoundingClientRect();
      return JSON.stringify(before) === JSON.stringify(sizes()) && icon.left >= row.querySelector('.age')!.getBoundingClientRect().right
        && icon.right <= row.getBoundingClientRect().right;
    }, renderToStaticMarkup(h(AttentionMark)));
    expect(stable).toBe(true);
    for (const zoom of [1, 0.55, 0.3]) {
      const cards = await page.evaluate(scale => {
        document.getElementById('board')!.style.transform = `scale(${scale})`;
        return [...document.querySelectorAll('.card')].map(card => {
          const rect = card.getBoundingClientRect();
          const plate = card.querySelector('.card-summary > .mx')!.getBoundingClientRect();
          const label = card.querySelector('.card-summary > .state')!.getBoundingClientRect();
          const provider = card.querySelector('.card-summary > .cr')!.getBoundingClientRect();
          const mark = card.querySelector('.attention-mark svg')!.getBoundingClientRect();
          const pin = card.querySelector('.chat-pin')?.getBoundingClientRect();
          return { markClear: mark.bottom <= plate.top + .01 && mark.left >= rect.left && mark.width > 0,
            fixed: card.hasAttribute('data-fixed-size'), pinned: !!pin, idle: card.matches('.is-idle'),
            x: (plate.left - rect.left) / scale, y: (plate.top - rect.top) / scale,
            w: plate.width / scale, h: plate.height / scale, gap: (label.left - plate.right) / scale,
            end: (rect.right - provider.right) / scale, clear: !pin || ((pin.bottom <= provider.top || pin.left >= provider.right - 2.01) && pin.top >= rect.top - 2.01 && pin.right <= rect.right + 2.01) };
        });
      }, zoom);
      for (const card of cards) {
        expect(card.x).toBeCloseTo(13);
        expect(card.y).toBeCloseTo(card.idle ? 13.5 : 15.5);
        expect(card.w).toBeCloseTo(15);
        expect(card.h).toBeCloseTo(15);
        expect(card.gap).toBeCloseTo(6);
        expect(card.end).toBeCloseTo(13);
        expect(card.markClear, JSON.stringify({ zoom, card })).toBe(true);
        expect(card.clear, JSON.stringify({ zoom, card })).toBe(true);
      }
    }
    const plates = await page.locator('.rail-group h2 > .mx, .board-total > .mx, .card-summary > .mx').evaluateAll(elements =>
      elements.map(el => ({ width: getComputedStyle(el).width, height: getComputedStyle(el).height,
        radii: [...el.querySelectorAll(':scope > circle')].map(dot => dot.getAttribute('r')) })));
    expect(plates).toHaveLength(10);
    for (const plate of plates) expect(plate).toEqual({ width: '15px', height: '15px', radii: Array(9).fill('1.75') });
  } finally {
    await browser.close();
  }
});
