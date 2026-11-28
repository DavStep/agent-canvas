import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { applyPatch, diffState, EMPTY_UI_STATE, PatchError, parseTargetKey } from './uiState.ts';
import { parseWidget, widgetShape, widgetText } from './widgets.ts';

describe('UI state patches', () => {
  it('applies add, replace, remove and test without touching the input', () => {
    const next = applyPatch(EMPTY_UI_STATE, [
      { op: 'replace', path: '/panels/agent/open', value: true },
      { op: 'add', path: '/board/lit/-', value: 'session:a' },
      { op: 'test', path: '/panels/agent/open', value: true },
    ]);
    expect(next.panels.agent.open).toBe(true);
    expect(next.board.lit).toEqual(['session:a']);
    expect(EMPTY_UI_STATE.panels.agent.open).toBe(false);
    expect(applyPatch(next, [{ op: 'remove', path: '/board/lit/0' }]).board.lit).toEqual([]);
  });

  it('refuses paths outside the state, prototype keys, move and failed tests', () => {
    expect(() => applyPatch(EMPTY_UI_STATE, [{ op: 'add', path: '/secret', value: 1 }])).toThrow(PatchError);
    expect(() => applyPatch(EMPTY_UI_STATE, [{ op: 'add', path: '/widgets/__proto__', value: { polluted: true } }])).toThrow(PatchError);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(() => applyPatch(EMPTY_UI_STATE, [{ op: 'move', from: '/open', path: '/board' }])).toThrow(PatchError);
    expect(() => applyPatch(EMPTY_UI_STATE, [{ op: 'test', path: '/panels/agent/open', value: true }])).toThrow(PatchError);
    expect(() => applyPatch(EMPTY_UI_STATE, [{ op: 'replace', path: '/panels/nope', value: 1 }])).toThrow(PatchError);
  });

  it('diffs one state into another, and the diff applies back', () => {
    const b = { ...EMPTY_UI_STATE, open: { session: 'x' }, board: { ...EMPTY_UI_STATE.board, lit: ['zone:z'] } };
    const ops = diffState(EMPTY_UI_STATE, b);
    expect(ops).toEqual([{ op: 'replace', path: '/open/session', value: 'x' }, { op: 'replace', path: '/board/lit', value: ['zone:z'] }]);
    expect(applyPatch(EMPTY_UI_STATE, ops)).toEqual(b);
    expect(diffState(b, b)).toEqual([]);
  });

  it('reads target keys', () => {
    expect(parseTargetKey('zone:folder:alpha')).toEqual({ kind: 'zone', id: 'folder:alpha' });
    expect(parseTargetKey('card:x')).toBeNull();
  });
});

describe('the widget catalogue', () => {
  it('takes bound and literal blocks', () => {
    const r = parseWidget({ title: 'Now', blocks: [
      { type: 'status', sessions: { state: 'interrupted' } },
      { type: 'chart', kind: 'line', categories: ['a', 'b'], series: [{ label: 's', values: [1, 2] }] },
      { type: 'table', columns: ['A', 'B'], rows: [['x', 1]] },
      { type: 'actions', items: [{ label: 'Go', action: { kind: 'open_session', id: 's1' } }] },
      { type: 'session', id: 's1' },
    ] });
    expect(r.ok).toBe(true);
  });

  it('answers what is wrong with a bad widget, so the agent can fix it', () => {
    const r = parseWidget({ blocks: [{ type: 'chart', kind: 'bar' }, { type: 'status', items: [], sessions: {} }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues).toMatch(/blocks/);
    expect(parseWidget({ blocks: [{ type: 'script', code: 'alert(1)' }] }).ok).toBe(false);
    expect(parseWidget({ blocks: [{ type: 'actions', items: [{ label: 'x', action: { kind: 'eval', code: '1' } }] }] }).ok).toBe(false);
    expect(parseWidget({ blocks: [] }).ok).toBe(false);
  });

  it('turns into a JSON schema for the realtime voice and Codex', () => {
    expect(() => z.toJSONSchema(z.object(widgetShape))).not.toThrow();
  });

  it('falls back to its text', () => {
    expect(widgetText({ title: 'T', blocks: [{ type: 'text', markdown: 'hello' }] })).toBe('T · hello');
    expect(widgetText({})).toBe('A widget');
  });
});
