// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Layout, SessionView } from '../../../shared/types.ts';
import { periodOf, predict, suggestionsFor, zoneIn } from './predict.ts';
import { boardRules } from './UiController.tsx';

const s = (id: string, name: string, extra: Partial<SessionView> = {}): SessionView => ({
  id, provider: 'claude', hostId: null, name, cwd: '/w/garden-sim', folder: 'garden-sim', state: 'idle', need: null, activity: null, rawStatus: '',
  stateSince: 0, startedAt: 0, branch: null, model: null, lastPrompt: null, lastAnswer: null, subagents: [], owner: 'nobody', ownerNote: null, host: null, ...extra,
});
const sessions = [
  s('a', 'Fix the login redirect', { state: 'needs_you', need: 'permission' }),
  s('b', 'Purchases in production', { state: 'needs_you', need: 'reply', interruption: { kind: 'limit', reason: 'Limit', resetsAt: null } as SessionView['interruption'] }),
  s('c', 'Reconnection dialog', { state: 'working', folder: 'garden-dashboard' }),
];
const layout: Layout = { version: 1, zones: [
  { id: 'folder:garden-sim', name: 'garden-sim', kind: 'folder', folder: 'garden-sim', x: 0, y: 0, hueIndex: 0 },
  { id: 'folder:garden-dashboard', name: 'garden-dashboard', kind: 'folder', folder: 'garden-dashboard', x: 0, y: 0, hueIndex: 1 },
], assignments: {} };
const ctx = { sessions, layout };

describe('predicting what the owner is asking', () => {
  it('"what\'s cut off" lights the interrupted sessions and previews their status card', () => {
    const g = predict("what's cut off", ctx)!;
    expect(g.intent).toBe('interrupted');
    expect(g.lit).toEqual(['session:b']);
    expect(g.card?.blocks[0]).toEqual({ type: 'status', sessions: { state: 'interrupted' } });
  });

  it('a project name glides to its zone, and narrows the rule', () => {
    expect(predict('how is garden-dashboard doing', ctx)).toMatchObject({ intent: 'zone', focus: { kind: 'zone', id: 'folder:garden-dashboard' } });
    const g = predict('what needs me in garden-sim', ctx)!;
    expect(g).toMatchObject({ intent: 'needs_you', focus: { kind: 'zone', id: 'folder:garden-sim' }, lit: ['session:a'] });
  });

  it('"usage" previews the usage card for the period named', () => {
    expect(predict('what did usage look like this month', ctx)?.card?.blocks[0]).toEqual({ type: 'usage', period: '30d' });
    expect(periodOf('cost today')).toBe('today');
  });

  it('"open …" suggests matching sessions, best first', () => {
    const g = predict('open the login', ctx)!;
    expect(g.intent).toBe('open');
    expect(g.suggestions[0]).toMatchObject({ kind: 'session', id: 'a', label: 'Fix the login redirect' });
    expect(suggestionsFor('zzz', ctx)).toEqual([]);
  });

  it('short or unrelated text previews nothing', () => {
    expect(predict('hi', ctx)).toBeNull();
    expect(predict('write a poem', ctx)).toBeNull();
    expect(predict('/clear', ctx)).toBeNull();
  });

  it('a zone name must be a whole word', () => {
    expect(zoneIn('garden-simulator', layout)).toBeNull();
    expect(zoneIn('in garden-sim now', layout)?.id).toBe('folder:garden-sim');
  });
});

describe('the board rules', () => {
  it('lights, ghosts and dims with the board\'s own selectors', () => {
    const css = boardRules({ lit: ['session:a'], ghostLit: ['zone:folder:x', 'session:a'], filterIds: ['c'], previews: [] });
    expect(css).toMatch(/\[data-card-id="a"\].*agui-light/);
    expect(css).toMatch(/data-zone-id="folder\\:x".*dashed/);
    expect(css).not.toMatch(/data-card-id="a"\]\) \{ outline/);
    expect(css).toMatch(/\[data-card-id\]:not\(\[data-card-id="c"\]\) \{ opacity/);
    expect(boardRules({ lit: [], ghostLit: [], filterIds: null, previews: [] })).toBe('');
  });
});
