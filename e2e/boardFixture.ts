import type { Page } from '@playwright/test';
import path from 'node:path';
import type { demoSnapshot } from '../server/demo.ts';
import { applyLayoutOp } from '../server/layoutOps.ts';
import type { Layout, LayoutOp } from '../shared/types.ts';

export async function loadFixture(page: Page, snapshot: ReturnType<typeof demoSnapshot>, persist = false) {
  if (persist) await page.exposeFunction('fixtureLayoutOp', (op: LayoutOp) => {
    snapshot.layout = applyLayoutOp(snapshot.layout, op);
    return snapshot.layout;
  });
  await page.addInitScript(({ s, persist }) => {
    let publish: ((value: typeof s) => void) | undefined;
    const saved = persist && localStorage.getItem('fixture-layout');
    if (saved) s.layout = JSON.parse(saved);
    Object.defineProperty(window, 'canvas', { value: {
      onSnapshot: (cb: (value: typeof s) => void) => {
        publish = cb;
        const update = () => {
          const next = structuredClone(s);
          next.generatedAt++;
          next.sessions[0]!.name = 'Updated during travel';
          cb(next);
        };
        window.addEventListener('fixture-update', update);
        queueMicrotask(() => cb(s));
        return () => window.removeEventListener('fixture-update', update);
      },
      layoutOp: async (op: LayoutOp) => {
        if (!persist) return;
        s.layout = await (window as unknown as { fixtureLayoutOp(op: LayoutOp): Promise<Layout> }).fixtureLayoutOp(op);
        localStorage.setItem('fixture-layout', JSON.stringify(s.layout));
        publish?.({ ...s, generatedAt: ++s.generatedAt });
      }, onOpenSession: () => () => {}, projectChat: async () => null,
      accounts: async () => { throw new Error('Offline fixture'); }, onAccountsChanged: () => () => {},
      permissions: async () => ({ notifications: 'on' }), onPreview: () => () => {}, onPreviewZoom: () => () => {},
    } });
  }, { s: snapshot, persist });
  await serveBoard(page);
}

export async function serveBoard(page: Page) {
  await page.route('http://board.test/**', route => {
    const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    return route.fulfill({ path: path.join('web/dist', file) });
  });
}
