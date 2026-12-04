import { expect, it } from 'vitest';
import { reportSummary } from './reportSummary.ts';

it('extracts outcomes and actionable advice from the original seven-day reports', () => {
  const advice = 'Follow-ups outnumbered new assignments. Check whether recurring acceptance criteria belong in the initial brief.';
  expect(reportSummary(['**Seven days through 2026-12-01**', 'Coordination $10 · work $40 at estimated API prices.',
    '7 finished canvas requests · 1 stopped.', advice].join('\n\n')))
    .toMatchObject({ usage: 'No quota snapshot recorded.', outcome: 'Past week · 7 finished · 1 stopped', next: advice });
});

it('keeps report-day and weekly counts distinct and skips completed relay receipts', () => {
  const lines = ['Canvas requests · 12 finished · 3 stopped (independent totals).',
    'Today through 2026-12-03 10:15 local · 2 assignments · 3 follow-ups · 1 finished · 0 stopped · 1 routing rejections.',
    '10:12 · Garden · continue_chat rejected because the orchestrator targeted its own chat. Worker finished. No relay action needed. Inspect `old`.',
    '09:50 · Orchard · continue_chat rejected because the worker was waiting for permission. At rejection the next action was an owner approval. Check its current state in the chat. Inspect `worker`.'];
  expect(reportSummary(lines.join('\n'))).toMatchObject({ outcome: 'Report day · 1 finished · 0 stopped · 1 rejected',
    next: 'Orchard · Check the approval in the originating chat.' });
  expect(reportSummary(lines.slice(0, 3).join('\n')).next).toBeUndefined();
});

it('uses the edited words once and leaves absent information out', () => {
  expect(reportSummary('Outcome: Ready to review\n\nNext step: Open the diff.')).toMatchObject({ outcome: 'Ready to review', next: 'Open the diff.' });
  expect(reportSummary('Blocker: Waiting for art.')).toMatchObject({ outcome: undefined, next: 'Waiting for art.' });
  expect(reportSummary('Compare the new build.')).toMatchObject({ outcome: 'Compare the new build.', next: undefined });
});

it('shows each provider on a separate line and keeps the action scoped to its quota', () => {
  const guidance = 'For optional Claude work under the Weekly Opus limit, wait until Dec 4, 4:00 AM.';
  const text = [
    'Account usage at publication · Claude · Weekly Opus 91% used / Codex · 5 h 0% used',
    'Canvas requests · 1 finished · 0 stopped (independent totals).',
    guidance,
  ].join('\n');
  expect(reportSummary(text)).toMatchObject({
    usage: 'Account usage at publication\nClaude · Weekly Opus 91% used\nCodex · 5 h 0% used',
    outcome: 'Past week · 1 finished · 0 stopped', next: guidance,
  });
});

it('projects only explicitly recorded request counts from earlier reports', () => {
  const old = reportSummary('2 finished canvas requests · 0 stopped.');
  expect(old.widget?.blocks[0]).toMatchObject({ type: 'stats', title: 'Past week · recorded requests',
    items: [{ value: '2' }, { value: '0' }] });
  expect(reportSummary('Owner edited out the metrics.').widget).toBeUndefined();
  expect(reportSummary('The seven-day window has no routing coverage.\nCanvas requests · 0 finished · 0 stopped (independent totals).').widget).toBeUndefined();
});
