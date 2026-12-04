import { test, expect } from '@playwright/test';
import { demoSnapshot } from '../server/demo.ts';
import { CANVAS_TOOLS, type CanvasApi } from '../server/agent/tools.ts';
import { applyLayoutOp } from '../server/layoutOps.ts';
import { withCleanNotes } from '../shared/boardNotes.ts';
import { loadFixture } from './boardFixture.ts';
import path from 'node:path';

test.use({ channel: process.platform === 'darwin' ? 'chrome' : undefined, viewport: { width: 1440, height: 900 } });

test('an agent-authored widget note survives a body edit, widget update and reload, and confirms its action', async ({ page }) => {
  const s = demoSnapshot(Date.now());
  const zone = s.layout.zones[0]!;
  s.layout = { version: 1, zones: [{ ...zone, x: 420, y: 100 }], assignments: {} };
  s.sessions = [];
  const api: CanvasApi = {
    snapshot: () => s, applyLayout: op => { s.layout = applyLayoutOp(s.layout, op); }, now: Date.now,
    startSession: async () => '', keepAttachments: async () => [], findFolders: async () => [],
    folderKind: async () => 'missing', openSession() {}, notes: { importFile: async () => { throw Error('No pictures in fixture'); } },
  };
  const run = (name: string, args: Record<string, unknown>) => CANVAS_TOOLS.find(t => t.name === name)!.handler(api, args);
  const rows = { type: 'table', columns: ['Check', 'Result'], rows: [['Build', 'Passed']] };
  const action = { type: 'actions', items: [{ label: 'Remove note', action: { kind: 'tool', name: 'delete_note', args: { id: 'fixture' } } }] };
  const created = await run('create_note', { title: 'Release checks', zoneId: zone.id, text: 'First pass.', widget: { blocks: [rows, action] } });
  expect(created.isError).toBe(false);
  const id = s.layout.notes![0]!.id;
  const calls: string[] = [];
  await page.exposeFunction('fixtureToolRun', (name: string, confirmed: boolean) => { calls.push(name + '/' + confirmed); return { text: 'Fixture action recorded.' }; });
  await page.addInitScript(() => {
    localStorage.setItem('agent-canvas:view', JSON.stringify({ x: 0, y: 0, k: 1 }));

  });
  await loadFixture(page, s, true);
  await page.goto('http://board.test/');
  const note = page.locator('[data-note-id="' + id + '"]');
  await expect(note.getByRole('cell', { name: 'Passed' })).toBeVisible();
  await note.getByLabel('Edit text block').click();
  await note.getByRole('textbox', { name: 'Note text' }).fill('Owner annotation.');
  await page.keyboard.press('Escape');
  await expect.poll(() => s.layout.notes![0]!.text).toBe('Owner annotation.');
  await page.reload();
  await expect(note.getByText('Owner annotation.')).toBeVisible();
  expect((await run('update_note', { id, widget: { blocks: [{ ...rows, rows: [...rows.rows, ['Review', 'Pending']] }, action] } })).isError).toBe(false);
  // Reopen the saved layout from the normal disk cleaner after the agent's update.
  const restored = withCleanNotes(JSON.parse(JSON.stringify(s.layout)));
  await page.evaluate(layout => localStorage.setItem('fixture-layout', JSON.stringify(layout)), restored);
  await page.reload();
  await expect(note.getByRole('cell', { name: 'Pending' })).toBeVisible();
  await expect(note.getByText('Owner annotation.')).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(window, 'canvasVoice', { value: { tools: async () => [{ name: 'delete_note', write: true }],
      runTool: (name: string, _args: unknown, confirmed: boolean) =>
        (window as unknown as { fixtureToolRun(n: string, c: boolean): Promise<unknown> }).fixtureToolRun(name, confirmed),
    } });
  });
  const button = note.getByRole('button', { name: 'Remove note' });
  await button.click();
  const confirm = note.getByRole('alertdialog', { name: 'Confirm' });
  await expect(confirm).toBeVisible();
  expect(calls).toEqual([]);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  expect(calls).toEqual([]);
  await button.click();
  await confirm.getByRole('button', { name: 'Confirm' }).click();
  await expect(note.getByRole('status')).toHaveText('Fixture action recorded.');
  expect(calls).toEqual(['delete_note/true']);
  if (process.env.REPORT_NODE_SHOTS) await note.screenshot({ path: path.join(process.env.REPORT_NODE_SHOTS, 'ordinary-widget.png') });
});
