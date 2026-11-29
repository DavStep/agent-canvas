import { describe, expect, test } from 'vitest';
import { blockSchema } from '../../../shared/agui/widgets.ts';
import type { MediaArtifact, Walkthrough } from '../../../shared/artifacts.ts';
import { checksBlock, filesBlock, taskBlocks, walkthroughStats } from './blocks.ts';
import { mergeCounts } from './store.ts';
import { EMPTY_COUNTS } from '../../../shared/artifacts.ts';

const valid = (b: unknown) => blockSchema.safeParse(b).success;

describe('artifacts as catalogue blocks', () => {
  test('a task list is a timeline with its progress; a long one stays within the catalogue', () => {
    const items = Array.from({ length: 45 }, (_, i) => ({ label: `Step ${i} ${'x'.repeat(i === 3 ? 400 : 0)}`, status: i < 10 ? 'done' as const : i === 10 ? 'active' as const : 'pending' as const }));
    const blocks = taskBlocks({ at: 1, items });
    expect(blocks).toHaveLength(3);
    expect(blocks.every(valid)).toBe(true);
    expect(blocks[0]).toMatchObject({ type: 'timeline', progress: { done: 10, total: 45 } });
    expect(blocks[1]).not.toHaveProperty('progress');
  });

  test('checks are a status list, failures first, each with a word for its state', () => {
    const b = checksBlock([{ label: 'npm test', status: 'pass', detail: '42 passed' }, { label: 'Safari', status: 'fail' }, { label: 'Restore', status: 'skip' }])!;
    expect(valid(b)).toBe(true);
    expect(b).toMatchObject({ type: 'status', items: [
      { label: 'Safari', detail: 'Failed', tone: 'error' },
      { label: 'npm test', detail: 'Passed · 42 passed', tone: 'ok' },
      { label: 'Restore', detail: 'Skipped', tone: 'idle' },
    ] });
    expect(checksBlock([])).toBeNull();
  });

  test("a walkthrough's facts: version, checks, files, evidence", () => {
    const w: Walkthrough = { title: 'x', version: '0.2.31', checks: [{ label: 'a', status: 'pass' }, { label: 'b', status: 'skip' }], media: ['m1', 'm2'], source: 'manifest', at: 1 };
    const media: MediaArtifact[] = [{ id: 'm1', kind: 'image', name: 'a.png', at: 1, from: 'saved' }, { id: 'm2', kind: 'video', name: 'b.mp4', at: 1, from: 'saved' }];
    const b = walkthroughStats(w, { files: [{ path: 'a.ts', added: 3, removed: 1, unified: '', edits: 1 }], media })!;
    expect(valid(b)).toBe(true);
    expect(b).toMatchObject({ type: 'stats', items: [
      { label: 'Version installed', value: '0.2.31' },
      { label: 'Checks', value: '1 passed', detail: '1 skipped', tone: 'ok' },
      { label: 'Files changed', value: '1', detail: '+3 −1' },
      { label: 'Evidence', value: '2', detail: '1 screenshots, 1 recordings' },
    ] });
    expect(walkthroughStats({ ...w, version: undefined, checks: [], media: [] }, { files: [], media: [] })).toBeNull();
  });

  test('changed files are a files block', () => {
    const b = filesBlock(Array.from({ length: 50 }, (_, i) => ({ path: `src/f${i}.ts`, added: i, removed: 0, unified: '', edits: 1 })))!;
    expect(valid(b)).toBe(true);
    expect(filesBlock([])).toBeNull();
  });
});

describe('counts on the page', () => {
  test('a push keeps the object of every session that did not change, so its card is not drawn again', () => {
    const a = { ...EMPTY_COUNTS, files: 1, rev: 3 };
    const b = { ...EMPTY_COUNTS, plan: true, rev: 7 };
    const old = { a, b };
    expect(mergeCounts(old, { a: { ...a }, b: { ...b } })).toBe(old);
    const next = mergeCounts(old, { a: { ...a }, b: { ...b, rev: 8, files: 2 } });
    expect(next.a).toBe(a);
    expect(next.b).toMatchObject({ files: 2 });
    expect(Object.keys(mergeCounts(old, { a: { ...a } }))).toEqual(['a']);
  });
});
