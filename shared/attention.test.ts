import { describe, expect, it } from 'vitest';
import type { SessionView } from './types.ts';
import { asksOwner, attentionOf, needsCount, replyReason, showsSomething } from './attention.ts';

/** A finished turn, as the reader shows it: waiting with need 'reply' until its chat is opened. */
const finished = (patch: Partial<SessionView>): Pick<SessionView, 'state' | 'need' | 'lastPrompt' | 'lastAnswer' | 'recentSteps' | 'answerEnd' | 'visuals'> =>
  ({ state: 'needs_you', need: 'reply', lastPrompt: 'Fix the login redirect', lastAnswer: null, recentSteps: [], ...patch });

describe('attention: Needs you or Done', () => {
  it('a plain completion is Done: nothing to check', () => {
    const s = finished({
      lastAnswer: 'Fixed the redirect loop in `auth.ts`: the callback now keeps the original path. Tests pass (42/42).\n\nLet me know if you need anything else.',
      recentSteps: [{ kind: 'edit', label: 'Edit auth.ts', status: 'done' }, { kind: 'command', label: 'Bash npm test', status: 'done' }],
    });
    expect(attentionOf(s)).toBe('done');
    expect(replyReason(s)).toBeNull();
  });

  it('a turn that ends on a question or a decision for the owner needs them', () => {
    expect(attentionOf(finished({ lastAnswer: 'Both fixes are ready.\n\nShould I also update the migration, or keep it for a later PR?' }))).toBe('needs');
    expect(replyReason(finished({ lastAnswer: 'Two ways to go:\n\n1. Cache per user\n2. Cache per org\n\nLet me know which you prefer.' }))).toBe('asks');
    expect(asksOwner('Done. Want me to open a pull request?')).toBe(true);
    // A question inside the explanation, or a closing courtesy, is not one for the owner.
    expect(asksOwner('Why did it fail? The token expired. I refreshed it and the build is green.')).toBe(false);
    expect(asksOwner('All set.\n\nAnything else?')).toBe(false);
    expect(asksOwner('Done.\n\n```ts\nconst x = ok ? a : b; // why?\n```')).toBe(false);
  });

  it('a long answer\'s closing question counts, from the end the reader keeps', () => {
    const s = finished({ lastAnswer: `${'Details. '.repeat(250)}`, answerEnd: '…so the cache is the culprit.\n\nDo you want me to clear it in production too?' });
    expect(replyReason(s)).toBe('asks');
  });

  it('an answer to the owner\'s question needs them: they asked to know', () => {
    const s = finished({ lastPrompt: 'Why does the deploy fail on Fridays?', lastAnswer: 'The cron job rotates the keys at 17:00 UTC, so builds after that use a stale token.' });
    expect(replyReason(s)).toBe('answered');
    // The same words as a request for work ("Can you…?") are not a question to answer.
    expect(attentionOf(finished({ lastPrompt: 'Can you fix the Friday deploy?', lastAnswer: 'Fixed: the job now refreshes the token first.' }))).toBe('done');
  });

  it('screenshots, images, video or a preview to look at need the owner', () => {
    expect(replyReason(finished({ lastPrompt: 'Make the empty state friendlier', lastAnswer: 'Updated the empty state. Screenshots: /tmp/verify/empty-light.png and /tmp/verify/empty-dark.png' }))).toBe('shows');
    expect(replyReason(finished({ lastAnswer: 'Recorded the flow: ![walkthrough](out/flow.gif)' }))).toBe('shows');
    expect(replyReason(finished({ lastAnswer: 'The demo video is at renders/intro.mp4.' }))).toBe('shows');
    expect(replyReason(finished({ lastAnswer: 'It runs at http://localhost:5173 — the new chart is on the dashboard.' }))).toBe('shows');
    // Images the turn's tools returned (a screenshot tool, a picture read), from the transcript.
    expect(replyReason(finished({ lastAnswer: 'Checked the layout at both widths; it holds.', visuals: true }))).toBe('shows');
    // Saying there is nothing to see is not something to see.
    expect(showsSomething({ lastAnswer: 'Fixed it. I could not take a screenshot in this environment.' })).toBe(false);
  });

  it('blocked and interrupted sessions always need the owner; others are neither', () => {
    for (const need of ['permission', 'question', 'terminal', 'interrupted'] as const) {
      expect(attentionOf({ state: 'needs_you', need })).toBe('needs');
    }
    expect(attentionOf({ state: 'working', need: null })).toBeNull();
    expect(attentionOf({ state: 'idle', need: null })).toBeNull();
  });

  it('counts only what really needs the owner', () => {
    expect(needsCount([
      finished({ lastAnswer: 'Done, all green.' }),
      finished({ lastAnswer: 'Which database should I use, Postgres or SQLite?' }),
      { state: 'needs_you', need: 'permission' },
      { state: 'working', need: null },
    ])).toBe(2);
  });
});
