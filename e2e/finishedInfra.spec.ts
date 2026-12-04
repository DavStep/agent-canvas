import { expect, test } from '@playwright/test';
import path from 'node:path';
import { demoSnapshot } from '../server/demo.ts';
import { session } from '../web/src/testSession.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

test('a successful command folds after reading it, remains reachable and returns for new work', async ({ page }) => {
  const now = Date.now(), snapshot = demoSnapshot(now);
  const folder = 'garden-sim', cwd = '/work/garden-sim';
  const base = { folder, cwd, stateSince: now - 60_000, lastPromptAt: now - 300_000, chatKind: 'infra' as const };
  snapshot.sessions = [
    session({ ...base, id: 'verify', name: 'Verify checkout', state: 'needs_you', need: 'reply', lastAnswer: 'Tests passed.' }),
    session({ ...base, id: 'ship', name: 'Release and install', outcome: { kind: 'verified', declared: true, where: { at: 'released', version: 'v0.1.10' } } }),
    session({ ...base, id: 'build', name: 'Build package', lastAnswer: 'Build failed.' }),
    session({ ...base, id: 'design', name: 'Review checkout copy', chatKind: 'task', state: 'working', activity: 'Reviewing checkout labels' }),
    session({ ...base, id: 'older', name: 'Previous checkout notes', chatKind: 'task', stateSince: now - 90_000_000, lastPromptAt: 1 }),
  ];
  snapshot.appVersion = '0.1.9';
  snapshot.sessions.push(session({ id: 'coordinator', name: 'Orchestrator', folder, cwd }));
  snapshot.projectChats = { [cwd]: 'coordinator' };
  snapshot.plans = [{ owner: 'coordinator', title: 'Checkout release', createdAt: 1, updatedAt: 1, steps: [
    { id: 'verify', title: 'Verify checkout tests', chat: 'verify' }, { id: 'ship', title: 'Release and install', chat: 'ship' },
  ] }];
  snapshot.layout.zones = snapshot.layout.zones.filter(z => z.folder === folder);
  snapshot.runs = [{ id: 'next', target: { kind: 'session', id: 'design' }, node: 'design', folder,
    edges: [{ from: 'verify', state: 'done' }], mode: 'all', prompt: 'Review copy', handOff: false, by: 'owner',
    createdAt: 1, status: 'started', reason: 'Started' }];
  await page.addInitScript(s => {
    let publish = () => {};
    Object.defineProperty(window, 'canvas', { value: {
      onSnapshot: (cb: (snap: typeof s) => void) => { publish = () => cb(structuredClone(s)); queueMicrotask(publish); return () => {}; },
      markSeen: async (ids: string[]) => {
        for (const c of s.sessions) if (ids.includes(c.id)) { c.state = 'idle'; c.need = null; }
        publish();
      },
      openChat: async (id: string) => ({ sessionId: id, provider: 'claude', owner: 'here', title: 'Verify checkout', cwd: '/work/garden-sim',
        items: [{ kind: 'user', id: 'u', text: 'Check checkout', images: [], at: 1 }], hasOlder: false, turn: 'idle', model: 'm',
        models: [{ id: 'm', label: 'Model M', isDefault: true }], mode: 'default', modes: [], banner: null }),
      closeChat: () => {}, onChat: () => () => {}, layoutOp: async () => {}, projectChat: async () => null,
      onOpenSession: () => () => {}, accounts: async () => { throw Error('Offline fixture'); }, onAccountsChanged: () => () => {},
      permissions: async () => ({ notifications: 'on' }), preview: async () => ({ url: null }), onPreview: () => () => {},
      onPreviewZoom: () => () => {}, canOpenInEditor: async () => false,
    } });
    window.addEventListener('new-infra-turn', () => {
      Object.assign(s.sessions[0]!, { state: 'working', need: null, activity: 'Checking new changes', lastPromptAt: Date.now() });
      publish();
    });
  }, snapshot);
  await page.route('http://board.test/**', r => r.fulfill({ path: path.join('web/dist', new URL(r.request().url()).pathname.slice(1) || 'index.html') }));
  await page.goto('http://board.test/');
  const chip = page.locator('.zone [data-card-id="verify"]');
  const toggle = page.getByRole('button', { name: '1 finished task', exact: true });
  const link = page.locator('.link-line[data-from="verify"]');
  const shoot = async (file: string) => {
    if (!process.env.INFRA_TASK_SHOTS) return;
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(process.env.INFRA_TASK_SHOTS, file) });
  };
  await page.getByTitle('Fit all zones (F)').click();
  await expect(chip).toContainText('Tests passed');
  await expect(page.locator('[data-card-id="ship"] .infra-status')).toContainText('Install pending');
  await expect(link).toBeVisible();
  await shoot('01-unread.png');
  await chip.click();
  await page.getByRole('button', { name: 'Close chat' }).click();
  await expect(toggle).toBeVisible();
  await expect(chip).toHaveCount(0);
  await expect(link).toBeHidden();
  await expect(page.locator('.board-navigation').getByText('Verify checkout', { exact: true })).toBeVisible();
  await shoot('02-finished.png');
  await toggle.click();
  await expect(chip).toBeVisible();
  await expect(link).toBeVisible();
  await shoot('03-expanded.png');
  await toggle.click();
  await page.locator('.orchestrator-card').getByRole('button', { name: /^Verify checkout tests:/ }).click();
  await expect(page.locator('.chat-screen')).toContainText('Verify checkout');
  await page.getByRole('button', { name: 'Close chat' }).click();
  await page.getByRole('button', { name: 'Search zones, sessions…' }).click();
  await page.getByRole('combobox', { name: 'Search zones and sessions' }).fill('Verify checkout');
  await expect(page.getByRole('option').filter({ hasText: 'Verify checkout' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Profile and usage' }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Canvas', exact: true }).click();
  const pref = page.getByRole('switch', { name: 'Hide finished infra tasks' });
  await expect(pref).toBeChecked();
  await pref.click();
  await expect(chip).toHaveCount(1);
  await pref.click();
  await page.keyboard.press('Escape');
  await expect(chip).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.dispatchEvent(new Event('new-infra-turn')));
  await expect(chip).toContainText('Working');
  await expect(toggle).toHaveCount(0);
  await shoot('04-resumed.png');
});
