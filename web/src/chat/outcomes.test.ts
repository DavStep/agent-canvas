import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChatItem } from '../../../shared/chat.ts';
import type { SessionView } from '../../../shared/types.ts';
import { session } from '../testSession.ts';
import { StateLine } from '../components/Card.tsx';
import { AssistantItem } from './items/AssistantItem.tsx';
import { turnOutcomes } from '../../../shared/turnOutcomes.ts';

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

  it('says the outcome as its state, and beside it only what the state does not say', () => {
    const line = (extra: Partial<SessionView>) => renderToStaticMarkup(createElement(StateLine, { session: finished(extra) }));
    const plan = line({ outcome: { kind: 'planned', declared: true } });
    expect(plan).toContain('<span class="request-state is-needs is-plan">');
    expect(plan).toContain('Plan ready</span>');
    expect(plan).not.toContain('card-outcome');
    const merged = line({ outcome: { kind: 'verified', where: { at: 'main' }, declared: false } });
    expect(merged).toContain('Done</span>');
    expect(merged).toContain('<span class="card-outcome-where">merged to main</span>');
    expect(merged).not.toContain('card-outcome-label');
    const unchecked = line({ outcome: { kind: 'unverified', where: { at: 'branch', branch: 'feat/x' }, declared: true } });
    expect(unchecked).toContain('<span class="request-state is-unchecked">');
    expect(unchecked).toContain('Unchecked</span>');
    expect(unchecked).toContain('feat/x · not merged');
    expect(line({ outcome: { kind: 'blocked', declared: true } })).toContain('<span class="request-state is-interrupted is-blocked">');
    // A plan that ends on a question is Plan ready, said once; another question is Asks you, and
    // the chip says the rest.
    const planAsks = line({ lastAnswer: 'The plan is in docs/x.md. Shall I build it?', outcome: { kind: 'planned', declared: true } });
    expect(planAsks).toContain('Plan ready</span>');
    expect(planAsks).not.toContain('Asks you');
    expect(planAsks).not.toContain('card-outcome');
    const asks = line({ lastAnswer: 'Fixed it. Want me to push?', outcome: { kind: 'unverified', declared: true } });
    expect(asks).toContain('Asks you');
    expect(asks).toContain('<span class="card-outcome-label">Changed · unverified</span>');
  });

  it('shows nothing while the session works or waits on a permission', () => {
    const outcome = { kind: 'planned', declared: true } as const;
    expect(renderToStaticMarkup(createElement(StateLine, { session: finished({ state: 'working', need: null, outcome }) }))).not.toContain('card-outcome');
    expect(renderToStaticMarkup(createElement(StateLine, { session: finished({ need: 'permission', outcome }) }))).not.toContain('card-outcome');
  });
});
