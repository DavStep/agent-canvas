import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { demoSnapshot } from '../server/demo.ts';
import { accountKey, type AccountReadRequest } from '../shared/account.ts';
import type { NewSessionRequest } from '../shared/bridge.ts';
import { loadFixture } from './boardFixture.ts';
import { signOutFixture } from './claudeSignOutFixture.ts';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });
test('Account and an open new-session draft follow just the signed-out login', async ({ page }) => {
  const f = await signOutFixture();
  try {
    const starts: NewSessionRequest[] = [];
    const saved = await readFile(path.join(f.native, 'login.json'));
    let offline = false, noAuth = false, apiKey = false;
    await page.exposeFunction('fixtureAccounts', async (r: AccountReadRequest) => {
      const view = await f.accounts(r);
      const rows = [view.claude, view.codex, ...view.profiles ?? []];
      for (const a of rows) {
        if (noAuth || (offline && a.profile)) Object.assign(a, { signedIn: false, unavailable: !noAuth, plan: null, windows: [], loginBinding: undefined });
      }
      if (apiKey) view.codex = { provider: 'codex', signedIn: true, subscription: false, plan: 'API key', email: null, windows: [], note: null };
      return view;
    });
    await page.exposeFunction('fixtureStart', async (req: NewSessionRequest) => {
      await f.checkStart(req);
      starts.push(req);
      return 'fixture-chat';
    });
    await loadFixture(page, demoSnapshot(Date.now()), false, undefined, { agentConnection: 'claude-login', agentKeys: { claude: false, codex: false },
      shownModels: { claude: null, codex: null }, acpAgents: f.scope.agents().map(a => ({ ...a, path: '/synthetic/adapter', install: null })) });
    await page.goto('http://board.test/');
    const rail = page.locator('.navrail'), rings = rail.locator('.usage-ring');
    const draft = page.getByRole('dialog', { name: 'New session' });
    const account = page.getByRole('dialog', { name: 'Settings' });
    const notify = () => page.evaluate(() => window.dispatchEvent(new Event('fixture-accounts-changed')));
    const open = () => page.locator('.new-session').click();
    const shot = async (name: string, surface: typeof draft) => {
      if (process.env.SIGNED_OUT_SHOTS) await surface.screenshot({ animations: 'disabled', path: path.join(process.env.SIGNED_OUT_SHOTS, name + '.png') });
    };
    await expect(rings).toHaveCount(3);
    await open();
    const field = draft.getByRole('textbox', { name: 'First message' });
    await field.fill('Keep this draft');
    // It opens on the orchestrator; choose Claude.
    await expect(draft.getByRole('radio', { name: 'Orchestrator' })).toBeChecked();
    await draft.getByRole('radio', { name: 'Claude', exact: true }).click();
    await expect(draft.getByRole('radio', { name: 'Claude', exact: true })).toBeChecked();
    const previous = await f.accounts();
    await f.signOut('native', accountKey(previous.claude));
    // Before the renderer receives the change, the main adapter must already refuse this start.
    await draft.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(draft.getByRole('alert')).toContainText('signed out');
    expect(starts).toHaveLength(0);
    await notify();
    const options = draft.getByRole('radio');
    await expect(options).toHaveText(['Orchestrator', 'Codex', 'Studio login']);
    await expect(draft.getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(field).toHaveValue('Keep this draft');
    await field.press('Enter');
    await expect(draft.getByRole('button', { name: 'Start', exact: true })).toBeDisabled();
    expect(starts).toHaveLength(0);
    await draft.getByRole('radio', { name: 'Studio login' }).click();
    await expect(draft.getByRole('button', { name: 'Start', exact: true })).toBeEnabled();
    await shot('new-session', draft);
    await draft.getByRole('button', { name: 'Start', exact: true }).click();
    await expect.poll(() => starts.length).toBe(1);
    expect(starts[0]).toMatchObject({ provider: 'acp', agent: 'studio', text: 'Keep this draft', loginBinding: expect.stringMatching(/^[a-f0-9]{64}$/) });
    await page.reload();
    await expect(rings).toHaveCount(2);
    await rail.getByRole('button', { name: 'Profile and usage' }).click();
    await expect(account.locator('.pf-panel')).toHaveCount(2);
    await expect(account.locator('.pf-panel .pf-plan')).toHaveText(['Team', 'Pro']);
    await shot('account', account);
    await account.getByRole('button', { name: 'Close', exact: true }).click();
    await page.reload();
    await expect(rings).toHaveCount(2);
    await open();
    await expect(options).toHaveText(['Orchestrator', 'Codex', 'Studio login']);
    offline = true; await notify();
    await expect(rail.locator('.usage-ring[aria-label*="Login unavailable"]')).toHaveCount(1);
    await expect(draft.getByRole('radio', { name: 'Studio login' })).toBeVisible();
    await writeFile(path.join(f.native, 'login.json'), saved);
    offline = false; await notify();
    await expect(options).toHaveText(['Orchestrator', 'Claude', 'Codex', 'Studio login']);
    // This draft opened on the orchestrator, and a login coming back does not move it.
    await expect(draft.getByRole('radio', { checked: true })).toHaveText('Orchestrator');
    noAuth = true; await notify();
    await expect(options).toHaveText(['Orchestrator']);
    await expect(rings).toHaveCount(0);
    await draft.getByRole('button', { name: 'Cancel' }).click();
    await rail.getByRole('button', { name: 'Profile and usage' }).click();
    await expect(account.getByText('No connected profiles.')).toBeVisible();
    await expect(account.getByText('Connect another account', { exact: true })).toBeVisible();
    apiKey = true; await notify();
    await expect(account.locator('.pf-plan')).toHaveText('API key');
    await account.getByRole('button', { name: 'Close', exact: true }).click();
    await open();
    await expect(options).toHaveText(['Orchestrator', 'Codex']);
    await expect(rings).toHaveCount(0);
  } finally { await f.close(); }
});
