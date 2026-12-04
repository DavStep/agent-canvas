import { describe, expect, it } from 'vitest';
import { promptLine, withFiles } from './attachments.ts';
import { briefDigest, markBrief, readBrief, stripBrief, withSummary } from './brief.ts';

describe('delegated briefs', () => {
  it('note their sender and title on one hidden first line, once', () => {
    const text = markBrief('Fix the zoning.', { from: 'orchestrator', title: 'Zoning fix' });
    expect(text.split('\n')[0]).toMatch(/^<!-- agent-canvas:brief \{.*\} -->$/);
    expect(readBrief(text)).toEqual({ mark: { from: 'orchestrator', title: 'Zoning fix' }, body: 'Fix the zoning.' });
    expect(markBrief(text, { from: 'agent' })).toBe(text);
    expect(readBrief('Plain words')).toEqual({ mark: null, body: 'Plain words' });
  });

  it('cannot close the comment early or inject through the title', () => {
    const text = markBrief('Body', { from: 'agent', title: 'a --> <script>x</script> -- "q"' });
    expect(text.split('\n')[0]!.indexOf('-->')).toBe(text.split('\n')[0]!.length - 3);
    expect(text).not.toContain('<script>');
    expect(readBrief(text).mark).toEqual({ from: 'agent', title: 'a --> <script>x</script> -- "q"' });
    // A note that is not ours (unknown sender, broken JSON) is left out but trusted with nothing.
    expect(readBrief('<!-- agent-canvas:brief {"from":"owner"} -->\nHi')).toEqual({ mark: null, body: 'Hi' });
    expect(readBrief('<!-- agent-canvas:brief {nope} -->\nHi')).toEqual({ mark: null, body: 'Hi' });
  });

  it('never shows as a line: cards, titles and previews read the brief without it', () => {
    const marked = markBrief('Review the parser', { from: 'orchestrator' });
    expect(promptLine(marked)).toBe('Review the parser');
    expect(promptLine(withFiles('claude', marked, [{ name: 'a.md', path: '/x/a.md' }]))).toBe('Review the parser');
    expect(promptLine(withFiles('codex', marked, [{ name: 'a.md', path: '/x/a.md' }]))).toBe('Review the parser');
    expect(stripBrief(marked)).toBe('Review the parser');
    expect(promptLine('<!-- canvas-result run-id -->\nReview the parser')).toBe('Review the parser');
  });

  it('open with the sender’s summary as a "Summary:" paragraph, unless they already do', () => {
    expect(withSummary('Details.', 'The header overlaps.\nDone when it fits.')).toBe('Summary: The header overlaps. Done when it fits.\n\nDetails.');
    expect(withSummary('**Summary:** Already here.\n\nDetails.', 'Other')).toBe('**Summary:** Already here.\n\nDetails.');
    expect(withSummary('Details.', undefined)).toBe('Details.');
    expect(withSummary('Details.', '  ')).toBe('Details.');
  });

  it('read at a glance: the title or first heading as the ask, the Summary paragraph or first prose as the summary', () => {
    const body = '## What happened\n\nA new folder zone "knowledge" appeared.\n\nSummary: Sessions inside a project stay in its zone. Done when the knowledge folder joins hold-the-wall.\n\n1. **Zoning.**';
    expect(briefDigest(body, { from: 'orchestrator' })).toEqual({
      ask: 'What happened', summary: 'Sessions inside a project stay in its zone. Done when the knowledge folder joins hold-the-wall.', more: true,
    });
    expect(briefDigest(body, { from: 'orchestrator', title: 'Keep sub-folders in their zone' }).ask).toBe('Keep sub-folders in their zone');
    expect(briefDigest('Agent canvas bug. Proceed without sign-off.\n\n## What happened\n\nDetails.', null))
      .toEqual({ ask: 'What happened', summary: 'Agent canvas bug. Proceed without sign-off.', more: true });
    expect(briefDigest('Add a test for **parse**.', null)).toEqual({ ask: '', summary: 'Add a test for **parse**.', more: false });
    expect(briefDigest('# Fix `zones` *now*', null)).toEqual({ ask: 'Fix zones now', summary: '', more: false });
  });
});
