import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { applyLayoutOp } from '../layoutOps.ts';
import { demoUsageSummary } from '../usage/demo.ts';
import { duplicateNote } from '../../shared/boardNotes.ts';
import type { Layout, LayoutOp } from '../../shared/types.ts';
import { ProcessReports } from './processReports.ts';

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
    expect(body).toContain('1 finished canvas requests');
    expect(body).toContain('60s shorter on average versus the preceding week (2 finished, mean 150s)');
    expect(body).toContain('1 repeated create');
    expect(body).toContain('Today so far');
  } finally { await reports.stop(); }
});
