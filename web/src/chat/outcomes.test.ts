import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChatItem } from '../../../shared/chat.ts';
import type { SessionView } from '../../../shared/types.ts';
import { session } from '../testSession.ts';
import { StateLine } from '../components/Card.tsx';
import { AssistantItem } from './items/AssistantItem.tsx';
import { turnOutcomes } from './outcomes.ts';

let n = 0;
const user = (text: string): ChatItem => ({ kind: 'user', id: `u${++n}`, at: n, text, images: [] } as ChatItem);
const say = (text: string, streaming = false): Extract<ChatItem, { kind: 'assistant' }> => ({ kind: 'assistant', id: `a${++n}`, at: n, text, streaming });
const tool = (kind: Extract<ChatItem, { kind: 'tool' }>['tool'], target: string, more: Partial<Extract<ChatItem, { kind: 'tool' }>> = {}): ChatItem =>
  ({ kind: 'tool', id: `t${++n}`, at: n, tool: kind, name: kind === 'command' ? 'Bash' : kind, target, status: 'done', output: '', exitCode: 0, diffs: [], ...more });

describe('turn outcomes in a thread', () => {
  it('each finished turn keys its outcome by its final answer, from its own steps', () => {
    const plan = [user('Design the badge'), tool('read', 'Thread.tsx'), say('Plan: a badge above the answer. Shall I build it?')];
    const fix = [user('Build it'), tool('edit', 'Card.tsx'), tool('command', 'npm test'), say('Outcome: Changed · verified · branch feat/outcome\n\nBuilt.')];
    const claimed = [user('And the card'), tool('command', 'npm test'), tool('edit', 'Card.tsx'), say('Outcome: Changed · verified\n\nDone.')];
    const map = turnOutcomes([...plan, ...fix, ...claimed], true);
    expect(map.get(plan[2]!.id)).toEqual({ kind: 'planned', declared: false });
    expect(map.get(fix[3]!.id)).toEqual({ kind: 'verified', where: { at: 'branch', branch: 'feat/outcome' }, declared: true });
    expect(map.get(claimed[3]!.id)).toMatchObject({ kind: 'unverified', declared: true });
  });

  it('a running, streaming or waiting turn has none yet; a failed check is no evidence', () => {
    const running = [user('Go'), tool('edit', 'a.ts'), say('Done.')];
    expect(turnOutcomes(running, false).size).toBe(0);
    expect(turnOutcomes([user('Go'), tool('edit', 'a.ts'), say('Do', true)], true).size).toBe(0);
    const failed = [user('Go'), tool('edit', 'a.ts'), tool('command', 'npm test', { status: 'failed', exitCode: 1 }), say('Fixed.')];
    expect(turnOutcomes(failed, true).get(failed[3]!.id)?.kind).toBe('unverified');
  });
});

describe('the answer badge', () => {
  it('opens the answer in place of its Outcome line', () => {
    const item = say('Outcome: Planned only\n\nThe plan.');
    const html = renderToStaticMarkup(createElement(AssistantItem, { item, outcome: { kind: 'planned', declared: true } }));
    expect(html).toContain('<div class="t-outcome is-planned" role="note" aria-label="Outcome: Planned only"');
    expect(html).toContain('<span class="t-outcome-kind">Planned only</span>');
    expect(html).not.toContain('Outcome:</');
    expect(html).toContain('<p>The plan.</p>');
    expect(html).not.toMatch(/<p>Outcome/);
  });

  it('says where the work went, and why a claim was not taken', () => {
    const html = renderToStaticMarkup(createElement(AssistantItem, { item: say('Outcome: Changed · verified\nDone.'),
      outcome: { kind: 'unverified', where: { at: 'branch', branch: 'feat/x' }, declared: true, note: 'Said verified, but no check passed after the last change in this turn' } }));
    expect(html).toContain('Changed · unverified');
    expect(html).toContain('<span class="t-outcome-where is-branch">Branch feat/x · not merged</span>');
    expect(html).toContain('<span class="t-outcome-note">Said verified, but no check passed');
  });
});

describe('the card', () => {
  const finished = (extra: Partial<SessionView>): SessionView => session({ id: 'demo', state: 'needs_you', need: 'reply', lastAnswer: 'The plan.', ...extra });

  it('says beside its state what a finished turn amounts to', () => {
    const html = renderToStaticMarkup(createElement(StateLine, { session: finished({ outcome: { kind: 'planned', declared: true } }) }));
    expect(html).toContain('<span class="card-outcome is-planned"');
    expect(html).toContain('Planned only');
    const merged = renderToStaticMarkup(createElement(StateLine, { session: finished({ outcome: { kind: 'verified', where: { at: 'main' }, declared: false } }) }));
    expect(merged).toContain('<span class="card-outcome-label">Changed · verified</span><span class="card-outcome-where">· merged to main</span>');
  });

  it('shows nothing while the session works or waits on a permission', () => {
    const outcome = { kind: 'planned', declared: true } as const;
    expect(renderToStaticMarkup(createElement(StateLine, { session: finished({ state: 'working', need: null, outcome }) }))).not.toContain('card-outcome');
    expect(renderToStaticMarkup(createElement(StateLine, { session: finished({ need: 'permission', outcome }) }))).not.toContain('card-outcome');
  });
});
