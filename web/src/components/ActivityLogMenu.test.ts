import { describe, expect, it } from 'vitest';
import { logStatus } from './ActivityLogMenu.tsx';

describe('activity log status', () => {
  const waiting = { state: 'needs_you' as const, need: 'reply' as const };

  it('keeps a blocked request its kind', () => {
    expect(logStatus({ kind: 'question' }, null, true)).toMatchObject({ tone: 'needs', label: 'Question' });
    expect(logStatus({ kind: 'permission' }, null, true)).toMatchObject({ tone: 'needs', label: 'Approval' });
    expect(logStatus({ kind: 'interrupted' }, null, false)).toMatchObject({ tone: 'interrupted', label: 'Interrupted' });
  });

  it('reads a plain finished turn as Done', () => {
    expect(logStatus({ kind: 'reply' }, { ...waiting, lastAnswer: 'Fixed the button.' }, true)).toMatchObject({ tone: 'done', label: 'Done' });
  });

  it('says Needs you only for the newest entry of a session that really needs the owner', () => {
    const asks = { ...waiting, lastAnswer: 'Should I also update the docs?' };
    expect(logStatus({ kind: 'reply' }, asks, true)).toMatchObject({ tone: 'needs', label: 'Needs you' });
    expect(logStatus({ kind: 'reply' }, asks, false)).toMatchObject({ tone: 'done', label: 'Done' });
    expect(logStatus({ kind: 'reply' }, { ...asks, state: 'idle' as const, need: null }, true).label).toBe('Done');
  });

  it('says To look at (purple) for the newest entry of a turn that made something to see', () => {
    const shots = { ...waiting, lastAnswer: 'Both themes hold.', look: [{ kind: 'image' as const, path: '/tmp/v/a.png' }] };
    expect(logStatus({ kind: 'reply' }, shots, true)).toMatchObject({ tone: 'look', icon: 'look', label: 'To look at' });
    expect(logStatus({ kind: 'reply' }, shots, false)).toMatchObject({ tone: 'done', label: 'Done' });
  });
});
