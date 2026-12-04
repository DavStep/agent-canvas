import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { applyLayoutOp } from '../layoutOps.ts';
import { demoUsageSummary } from '../usage/demo.ts';
import { duplicateNote } from '../../shared/boardNotes.ts';
import type { AccountsView } from '../../shared/account.ts';
import type { Layout, LayoutOp } from '../../shared/types.ts';
import { ProcessReports, restorePublishedReports, restoreReportKinds } from './processReports.ts';

it('publishes once per local day, preserves copied and edited notes, expires originals after relaunch', async () => {
  let now = new Date(2026, 6, 5, 9).getTime();
  const day = 86_400_000;
  const dir = await mkdtemp(path.join(tmpdir(), 'canvas-reports-'));
  const file = path.join(dir, 'process-reports.json');
  let layout: Layout = { version: 1, zones: [], assignments: {} };
  const apply = (op: LayoutOp) => { layout = applyLayoutOp(layout, op); };
  const open = () => ProcessReports.open(file, {
    layout: () => layout, apply, usage: async () => demoUsageSummary('30d', now, '/agent'),
  }, () => now);
  let reports = await open();
  const enable = vi.fn(async () => {});
  try {
    await reports.initializeRoutine(enable);
    reports.record('completed', 60_000);
    const [first, repeat] = await Promise.all([reports.publish(), reports.publish()]);
    expect(first).toEqual(repeat);
    expect(layout.zones.map(z => z.name)).toEqual(['Process reports']);
    const original = layout.notes![0]!;
    expect(original.text).toContain('1 finished');
    expect(original.kind).toBe('process-report');
    const legacy = { ...original, kind: undefined, height: 1634 };
    const ordinary = { ...legacy, id: 'note:' + 'a'.repeat(32) };
    const restored = restoreReportKinds({ ...layout, notes: [legacy, ordinary] });
    expect(restored.notes).toEqual([{ ...legacy, kind: 'process-report' }, ordinary]);
    apply({ type: 'resizeNote', id: original.id, width: 508, height: 102 });
    const copy = duplicateNote(original, original.place, now);
    apply({ type: 'addNote', note: copy });
    await reports.stop();
    reports = await open();
    await reports.initializeRoutine(enable);
    expect(enable).toHaveBeenCalledTimes(1);
    expect(await reports.publish()).toContain('Already published');
    now += day;
    await reports.publish();
    const second = layout.notes!.at(-1)!;
    expect(second.width).toBe(508);
    expect(second.text).toContain('60s');
    apply({ type: 'editNote', id: second.id, patch: { text: 'Keep this finding', editedAt: now } });
    await reports.stop();
    now += 15 * day;
    reports = await open();
    expect(layout.notes?.map(n => n.id)).toEqual([copy.id, second.id]);
  } finally {
    await reports.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

it('captures subscription windows once per published report and never turns the price estimate into quota', async () => {
  const now = +new Date(2026, 8, 4, 12);
  const base = { signedIn: true, subscription: true, email: 'private@example.test', plan: 'pro', note: null };
  const accounts = vi.fn(async (): Promise<AccountsView> => ({
    claude: { ...base, provider: 'claude', windows: [
      { label: '5 h', usedPercent: 0, resetsAt: null },
      { label: 'Weekly Opus', usedPercent: 91, resetsAt: now + 86400000 },
    ] },
    codex: { ...base, provider: 'codex', windows: [
      { label: 'Weekly', usedPercent: 90, resetsAt: now - 1 }, { label: 'Reviews', usedPercent: null, resetsAt: null },
    ] },
  }));
  let layout: Layout = { version: 1, zones: [], assignments: {} };
  const reports = await ProcessReports.open(null, { layout: () => layout, apply: op => { layout = applyLayoutOp(layout, op); },
    usage: async () => demoUsageSummary('30d', now, '/agent'), accounts }, () => now);
  try {
    reports.record('completed');
    await reports.publish();
    await reports.publish();
    expect(accounts).toHaveBeenCalledOnce();
    const body = layout.notes![0]!.text;
    expect(body).toContain('Claude · Weekly Opus 91% used');
    expect(body).toContain('5 h · 0% used');
    expect(body).toContain('Previously 90% used');
    expect(body).toContain('Reviews · Not reported');
    expect(body).toContain('For optional Claude work');
    expect(body).not.toMatch(/\$|priced usage|private@example/);
  } finally { await reports.stop(); }
});

it('compares completed requests across two full weeks and excludes the current day', async () => {
  let now = +new Date(2026, 8, 1, 10);
  let layout: Layout = { version: 1, zones: [], assignments: {} };
  const reports = await ProcessReports.open(null, {
    layout: () => layout,
    apply: op => { layout = applyLayoutOp(layout, op); },
    usage: async () => demoUsageSummary('30d', now, '/agent'),
  }, () => now);
  try {
    now = +new Date(2026, 8, 3, 10);
    reports.record('completed', 120_000);
    reports.record('completed', 180_000);
    now = +new Date(2026, 8, 12, 10);
    reports.record('completed', 90_000);
    reports.record('replayed');
    now = +new Date(2026, 8, 16, 10);
    reports.record('completed', 999_000);
    await reports.publish();
    const body = layout.notes![0]!.text;
    expect(body).toContain('Canvas requests · 1 finished');
    expect(body).toContain('60s shorter on average versus the preceding week (2 finished, mean 150s)');
    expect(body).toContain('1 repeated create');
    expect(body).toContain('Today through');
  } finally { await reports.stop(); }
});

it('reads legacy counts, labels partial coverage and prints only verified incident joins in either publication path', async () => {
  const { writeFile, readFile } = await import('node:fs/promises');
  const { dayKey } = await import('../usage/summary.ts');
  const dir = await mkdtemp(path.join(tmpdir(), 'receipt-report-'));
  const file = path.join(dir, 'history.json');
  const start = +new Date(2026, 9, 3, 10, 55);
  const day = dayKey(start);
  const counts = { created: 1, continued: 2, verified: 0, replayed: 0, refused: 1, completed: 0, stopped: 1, elapsedMs: 0, linkedStarts: 0, linkedWaitMs: 0 };
  await writeFile(file, JSON.stringify({ since: start, days: { [day]: counts }, notes: [] }));
  let now = start + 3600000;
  let layout: Layout = { version: 1, zones: [], assignments: {} };
  const reports = await ProcessReports.open(file, { layout: () => layout, apply: op => { layout = applyLayoutOp(layout, op); },
    usage: async () => demoUsageSummary('30d', now, '/agent'), outcome: key => key === 'delivery-one' ? 'finished' : undefined }, () => now);
  try {
    reports.failure({ origin: 'example-chat', project: 'Example', action: 'continue_chat', reason: 'self' }, 'delivery-one');
    reports.linked(50000, { ready: 25000, dependency: 20000, unknown: 5000, causes: { capacity: 25000, approval: 0, other: 0 }, destination: 'target-chat' });
    now = +new Date(2026, 9, 4, 9);
    await reports.publish();
    const body = layout.notes![0]!.text;
    for (const phrase of ['10:55', '11:55', '1 rejection has only an aggregate count', '1 stopped (independent totals)',
      'orchestrator targeted its own chat', 'No relay action needed', 'Inspect `example-chat`', 'Earlier follow-up totals have no recorded kind',
      'mean 20s waiting for dependencies', '25s ready but waiting', '5s unobserved', 'Longest ready wait · 25s for `target-chat`',
      'Account-wide snapshot', '30-day usage', 'Timing comparison incomplete']) expect(body).toContain(phrase);
    expect((JSON.parse(await readFile(file, 'utf8'))).incidents).toHaveLength(1);
    expect(await reports.publish()).toContain('Already published');
  } finally { await reports.stop(); await rm(dir, { recursive: true, force: true }); }
});

it('recovers a renamed publisher note by receipt, independently of its last edit or zone', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'report-receipts-'));
  const file = path.join(dir, 'process-reports.json');
  const now = +new Date(2026, 6, 5, 9);
  let layout: Layout = { version: 1, zones: [], assignments: {} };
  const reports = await ProcessReports.open(file, { layout: () => layout,
    apply: op => { layout = applyLayoutOp(layout, op); }, usage: async () => demoUsageSummary('30d', now, '/fixture') }, () => now);
  try {
    reports.record('completed');
    await reports.publish();
    const original = layout.notes![0]!;
    expect(original.widget?.blocks[0]).toMatchObject({ type: 'stats', items: [
      { label: 'Finished', value: '1' }, { label: 'Stopped', value: '0' },
    ] });
    const legacy = { ...original, kind: undefined, widget: undefined, title: 'Owner title', editedAt: now + 86400000 };
    const other = { ...legacy, id: 'note:' + 'f'.repeat(32) };
    const saved = { ...layout, notes: [legacy, other] };
    const restored = await restorePublishedReports(saved, file);
    expect(restored.notes).toEqual([{ ...legacy, kind: 'process-report' }, other]);
    expect(await restorePublishedReports(restored, file)).toEqual(restored);
  } finally { await reports.stop(); await rm(dir, { recursive: true, force: true }); }
});
