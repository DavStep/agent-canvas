import { describe, expect, it } from 'vitest';
import type { SessionView } from './types.ts';
import { asksOwner, attentionOf, holdsTurn, lookCount, lookSummary, needsCount, replyReason } from './attention.ts';

/** A finished turn, as the reader shows it: waiting with need 'reply' until its chat is opened. */
const finished = (patch: Partial<SessionView>): Pick<SessionView, 'state' | 'need' | 'lastPrompt' | 'lastAnswer' | 'recentSteps' | 'answerEnd' | 'look'> =>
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

  it('screenshots, video or a preview the turn made are To look at (purple), not Needs you', () => {
    const shots = finished({ lastAnswer: 'Updated the empty state; both themes hold.', look: [
      { kind: 'image', path: '/tmp/verify/empty-light.png' }, { kind: 'image', path: '/tmp/verify/empty-dark.png' }] });
    expect(replyReason(shots)).toBe('shows');
    expect(attentionOf(shots)).toBe('look');
    expect(attentionOf(finished({ lastAnswer: 'Recorded it.', look: [{ kind: 'video', path: '/Users/me/rec/flow.mp4' }] }))).toBe('look');
    expect(attentionOf(finished({ lastAnswer: 'It runs.', look: [{ kind: 'preview', url: 'http://localhost:5173' }] }))).toBe('look');
    // A question for the owner outranks it: amber.
    expect(attentionOf(finished({ lastAnswer: 'Here are both. Which do you prefer?', look: [{ kind: 'image' }] }))).toBe('needs');
  });

  it('words alone are nothing to look at: paths, "screenshots" and plans are Done', () => {
    // Session 5fde44bb's last turn, whose words 0.2.10 read as something to look at.
    const statusOnly = finished({ lastPrompt: 'Go ahead with update-app --allow-pending', lastAnswer: [
      "I've started installing 0.2.13. The app will quit, install and reopen, and since this session runs inside the app, I'm stopping here until it's back.",
      "- **After the relaunch:** I'll check the installed version and the update log. Then I'll save the 64px and large screenshots and the motion frames to `/tmp/verify-ring2/after`, alongside the 0.2.11 \"before\" set for comparison.",
    ].join('\n\n') });
    expect(attentionOf(statusOnly)).toBe('done');
    expect(attentionOf(finished({ lastAnswer: 'Screenshots: /tmp/verify/a.png, and it runs at http://localhost:5173.' }))).toBe('done');
  });

  it('says what there is to look at, and where', () => {
    expect(lookSummary([1, 2, 3].map((n) => ({ kind: 'image' as const, path: `/tmp/verify-ring2/after/shot-${n}.png` })))).toBe('3 screenshots in /tmp/verify-ring2/after');
    expect(lookSummary([{ kind: 'image', path: '/Users/me/out/after.png' }])).toBe('after.png');
    expect(lookSummary([{ kind: 'image', path: '/Users/me/a/x.png' }, { kind: 'image', path: '/Users/me/b/y.png' }])).toBe('2 images');
    expect(lookSummary([{ kind: 'video', path: '/Users/me/rec/a.mp4' }, { kind: 'image', path: '/Users/me/rec/b.png' }])).toBe('A video and an image in ~/rec');
    expect(lookSummary([{ kind: 'image' }])).toBe('A screenshot');
    // A long temporary folder keeps its last two names.
    expect(lookSummary(['a', 'b'].map((n) => ({ kind: 'image' as const, path: `/var/folders/2s/g_x43drx6vsdf2rpxxbby8hw0000gn/T/demo-look/s1/${n}-screenshot.png` }))))
      .toBe('2 screenshots in …/demo-look/s1');
    expect(lookSummary([{ kind: 'preview', url: 'http://localhost:5173/' }])).toBe('Preview at localhost:5173');
  });

  it('a turn that handed its work to other sessions is done, not "Answered", unless it also asks', () => {
    const handoffs = [{ id: '2881ca08', name: 'One-row top bar and planet chat morph' }];
    const asked = { lastPrompt: 'Can the globe sit lower? Why is it so high?', lastAnswer: 'I sent your note to the top bar session.' };
    expect(attentionOf(finished(asked))).toBe('needs'); // answered from its own knowledge
    expect(attentionOf(finished({ ...asked, handoffs }))).toBe('done');
    expect(attentionOf(finished({ ...asked, handoffs, lastAnswer: 'Sent. Should I also tell the orchestrator?' }))).toBe('needs');
    expect(attentionOf(finished({ ...asked, handoffs, look: [{ kind: 'image' }] }))).toBe('look');
  });

  it('blocked and interrupted sessions always need the owner; others are neither', () => {
    for (const need of ['permission', 'question', 'terminal', 'interrupted'] as const) {
      expect(attentionOf({ state: 'needs_you', need })).toBe('needs');
    }
    expect(attentionOf({ state: 'working', need: null })).toBeNull();
    expect(attentionOf({ state: 'idle', need: null })).toBeNull();
  });

  it('counts only what really needs the owner, and apart from it what is to look at', () => {
    expect(lookCount([finished({ look: [{ kind: 'image' }] }), finished({ lastAnswer: 'Done.' })])).toBe(1);
    expect(needsCount([
      finished({ look: [{ kind: 'image' }] }),
      finished({ lastAnswer: 'Done, all green.' }),
      finished({ lastAnswer: 'Which database should I use, Postgres or SQLite?' }),
      { state: 'needs_you', need: 'permission' },
      { state: 'working', need: null },
    ])).toBe(2);
  });
});

describe('attention: what the turn amounts to picks the word (shared/outcome.ts)', () => {
  const done = (extra: Partial<SessionView>): Partial<SessionView> & Pick<SessionView, 'state' | 'need'> =>
    ({ state: 'needs_you', need: 'reply', lastPrompt: 'Build the badge', lastAnswer: 'Done.', ...extra });

  it('Plan ready and Blocked need the owner; Unchecked is finished; Done is left for work changed and checked', () => {
    expect(replyReason(done({ outcome: { kind: 'planned', declared: true } }))).toBe('plan');
    expect(attentionOf(done({ outcome: { kind: 'planned', declared: false } }))).toBe('needs');
    expect(attentionOf(done({ outcome: { kind: 'blocked', declared: true } }))).toBe('needs');
    expect(replyReason(done({ outcome: { kind: 'unverified', declared: true } }))).toBe('unchecked');
    expect(attentionOf(done({ outcome: { kind: 'unverified', declared: true } }))).toBe('done');
    expect(replyReason(done({ outcome: { kind: 'verified', declared: true } }))).toBeNull();
    expect(needsCount([done({ outcome: { kind: 'planned', declared: true } }), done({ outcome: { kind: 'verified', declared: true } })])).toBe(1);
  });

  it('a plan that ends on a question is Plan ready; other questions are Asks you; a plan beats something to look at; a delegated turn stays done', () => {
    expect(replyReason(done({ lastAnswer: 'Plan in docs/x.md. Shall I build it?', outcome: { kind: 'planned', declared: true } }))).toBe('plan');
    expect(replyReason(done({ lastAnswer: 'Blocked on access. Can you add me?', outcome: { kind: 'blocked', declared: true } }))).toBe('blocked');
    expect(replyReason(done({ lastAnswer: 'Fixed it. Want me to push?', outcome: { kind: 'verified', declared: true } }))).toBe('asks');
    const shot = { look: [{ kind: 'image' as const, path: '/x/a.png' }] };
    expect(replyReason(done({ ...shot, outcome: { kind: 'planned', declared: true } }))).toBe('plan');
    expect(replyReason(done({ ...shot, outcome: { kind: 'unverified', declared: true } }))).toBe('shows');
    expect(attentionOf(done({ handoffs: [{ id: 'a', name: 'Zones' }], outcome: { kind: 'planned', declared: false } }))).toBe('done');
  });

  it('a declared Answer only is Answered; a changed turn never is', () => {
    expect(replyReason(done({ outcome: { kind: 'answer', declared: true } }))).toBe('answered');
    expect(replyReason(done({ outcome: { kind: 'answer', declared: false } }))).toBeNull();
    expect(replyReason(done({ lastPrompt: 'Why is it slow?', outcome: { kind: 'verified', declared: true } }))).toBeNull();
  });
});

describe('attention: a question left in a finished answer', () => {
  const asked = { state: 'needs_you', need: 'question', askedInAnswer: true } as const;
  it('counts toward Needs you, but does not hold a turn open', () => {
    expect(needsCount([asked as unknown as SessionView])).toBe(1);
    expect(holdsTurn(asked)).toBe(false);
    expect(holdsTurn({ state: 'needs_you', need: 'question' })).toBe(true);
    expect(holdsTurn({ state: 'needs_you', need: 'permission' })).toBe(true);
    expect(holdsTurn({ state: 'needs_you', need: 'reply' })).toBe(false);
  });
});
