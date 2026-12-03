import { expect, it } from 'vitest';
import { reportSummary } from './reportSummary.ts';

it('extracts outcomes and actionable advice from the original seven-day reports', () => {
  const advice = 'Follow-ups outnumbered new assignments. Check whether recurring acceptance criteria belong in the initial brief.';
  expect(reportSummary(['**Seven days through 2026-12-01**', 'Coordination $10 · work $40 at estimated API prices.',
    '7 finished canvas requests · 1 stopped.', advice].join('\n\n')))
    .toEqual({ outcome: 'Past week · 7 finished · 1 stopped', next: advice });
});

it('keeps report-day and weekly counts distinct and skips completed relay receipts', () => {
  const lines = ['Canvas requests · 12 finished · 3 stopped (independent totals).',
    'Today through 2026-12-03 10:15 local · 2 assignments · 3 follow-ups · 1 finished · 0 stopped · 1 routing rejections.',
    '10:12 · Garden · continue_chat rejected because the orchestrator targeted its own chat. Worker finished. No relay action needed. Inspect `old`.',
    '09:50 · Orchard · continue_chat rejected because the worker was waiting for permission. At rejection the next action was an owner approval. Check its current state in the chat. Inspect `worker`.'];
  expect(reportSummary(lines.join('\n'))).toEqual({ outcome: 'Report day · 1 finished · 0 stopped · 1 rejected',
    next: 'Orchard · Check the approval in the originating chat.' });
  expect(reportSummary(lines.slice(0, 3).join('\n')).next).toBeUndefined();
});

it('uses the edited words once and leaves absent information out', () => {
  expect(reportSummary('Outcome: Ready to review\n\nNext step: Open the diff.')).toEqual({ outcome: 'Ready to review', next: 'Open the diff.' });
  expect(reportSummary('Blocker: Waiting for art.')).toEqual({ outcome: undefined, next: 'Waiting for art.' });
  expect(reportSummary('Compare the new build.')).toEqual({ outcome: 'Compare the new build.', next: undefined });
});
