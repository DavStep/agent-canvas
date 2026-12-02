import { describe, expect, it } from 'vitest';
import { answerAsks, answerBody, declaredOutcome, outcomeText, turnFacts, turnOutcome, type TurnStep, openQuestion } from './outcome.ts';

const edit = (text = 'a.ts'): TurnStep => ({ kind: 'edit', text, ok: true });
const run = (text: string, ok: boolean | null = true): TurnStep => ({ kind: 'command', text, ok });
const tool = (text: string, ok: boolean | null = true): TurnStep => ({ kind: 'tool', text, ok });

describe('declared outcome', () => {
  it('reads the first line in its forms, and the answer without it', () => {
    expect(declaredOutcome('Outcome: Changed · verified · merged to main\n\nFixed the zones.')).toEqual({ kind: 'verified', where: { at: 'main' }, body: 'Fixed the zones.' });
    expect(declaredOutcome('**Outcome:** Planned only\nThe design.')).toMatchObject({ kind: 'planned', body: 'The design.' });
    expect(declaredOutcome('\n  outcome: answer only')).toMatchObject({ kind: 'answer' });
    expect(declaredOutcome('Outcome: Blocked — no access to the repo')).toMatchObject({ kind: 'blocked' });
    expect(declaredOutcome('Outcome: Changed · unverified · branch `feat/x` (not merged)')).toMatchObject({ kind: 'unverified', where: { at: 'branch', branch: 'feat/x' } });
    expect(declaredOutcome('Outcome: Changed · verified · released v0.0.6')!.where).toEqual({ at: 'released', version: 'v0.0.6' });
    expect(declaredOutcome('Outcome: Changed · verified · installed 0.2.33')!.where).toEqual({ at: 'installed', version: '0.2.33' });
    expect(declaredOutcome('Outcome: Changed · not verified · not merged')).toMatchObject({ kind: 'unverified' });
    expect(declaredOutcome('Outcome: Changed · not verified · not merged')!.where).toBeUndefined();
  });

  it('is only the first line, and only one it understands', () => {
    expect(declaredOutcome('Done.\nOutcome: Changed · verified')).toBeNull();
    expect(declaredOutcome('Outcome: who knows')).toBeNull();
    expect(declaredOutcome('The outcome: better zones')).toBeNull();
    expect(answerBody('Plain answer.')).toBe('Plain answer.');
  });
});

describe('turn facts', () => {
  it('a check counts only after the last change; landing (commit, push) is not a change a check must follow', () => {
    expect(turnFacts([edit(), run('npm test')])).toEqual({ changed: true, checked: true });
    expect(turnFacts([run('npm test'), edit()])).toEqual({ changed: true, checked: false });
    expect(turnFacts([edit(), run('npm test', false)])).toEqual({ changed: true, checked: false });
    expect(turnFacts([edit(), run('npm test', null)])).toEqual({ changed: true, checked: false });
    expect(turnFacts([edit(), run('npx tsc --noEmit -p .'), run('git commit -m x'), run('git push origin feat/x')]))
      .toEqual({ changed: true, checked: true, where: { at: 'branch', branch: 'feat/x' } });
    expect(turnFacts([edit(), tool('mcp__canvas_browser__app_verify')]).checked).toBe(true);
    expect(turnFacts([run('git status'), run('rg zones'), tool('Read')])).toEqual({ changed: false, checked: false });
  });

  it('shell edits are changes; a failed edit is not', () => {
    expect(turnFacts([run("sed -i '' 's/a/b/' x.ts")]).changed).toBe(true);
    expect(turnFacts([run('cat > notes.md <<EOF')]).changed).toBe(true);
    expect(turnFacts([{ kind: 'edit', text: 'a.ts', ok: false }]).changed).toBe(false);
  });

  it('where the work went: the furthest place a command took it', () => {
    expect(turnFacts([edit(), run('git switch -c fix/zones')]).where).toEqual({ at: 'branch', branch: 'fix/zones' });
    expect(turnFacts([edit(), run('git switch -c fix/zones'), run('git push origin 3c78cb9:refs/heads/main')]).where).toEqual({ at: 'main' });
    expect(turnFacts([edit(), run('git push origin main'), run('gh release create v0.0.6 --notes x')]).where).toEqual({ at: 'released', version: 'v0.0.6' });
    expect(turnFacts([edit(), run('npm run update-app')]).where).toBeUndefined();
    expect(turnFacts([edit(), run('npm run install-app')]).where).toBeUndefined();
    expect(turnFacts([edit(), run('git push origin main', false)]).where).toBeUndefined();
  });
});

describe('turn outcome', () => {
  it('never shows verified without a passing check after the last change', () => {
    const o = turnOutcome('Outcome: Changed · verified · merged to main\nDone.', [edit()]);
    expect(o).toMatchObject({ kind: 'unverified', where: { at: 'main' }, declared: true });
    expect(o!.note).toMatch(/no check passed/);
    expect(turnOutcome('Outcome: Changed · verified\nDone.', null)!.kind).toBe('unverified');
    expect(turnOutcome('Outcome: Changed · verified\nDone.', [edit(), run('npm test')])).toEqual({ kind: 'verified', declared: true });
  });

  it('takes where from the steps when the line does not say', () => {
    expect(turnOutcome('Outcome: Changed · verified\nDone.', [edit(), run('npm test'), run('git push origin main')]))
      .toEqual({ kind: 'verified', where: { at: 'main' }, declared: true });
  });

  it('without a line: no changes is Planned only or Answer only', () => {
    expect(turnOutcome('## Plan\n\n1. Add a badge.\n\nShall I build it?', [tool('Read')])).toEqual({ kind: 'planned', declared: false });
    expect(turnOutcome('The design is in docs/agui.md. Approve and I will build it.', [])).toMatchObject({ kind: 'planned' });
    expect(turnOutcome('Zones are keyed by folder in server/zones.ts.', [tool('Grep')])).toEqual({ kind: 'answer', declared: false });
    expect(turnOutcome('Fixed.', [edit()])).toEqual({ kind: 'unverified', declared: false });
    expect(turnOutcome('Fixed.', [edit(), run('npm test')])).toEqual({ kind: 'verified', declared: false });
    expect(turnOutcome('Anything', null)).toBeNull();
    expect(turnOutcome('', [])).toBeNull();
  });

  it('reads as one line', () => {
    expect(outcomeText({ kind: 'unverified', where: { at: 'branch', branch: 'feat/x' }, declared: true })).toBe('Changed · unverified · Branch feat/x · not merged');
    expect(outcomeText({ kind: 'planned', declared: false })).toBe('Planned only');
  });
});

describe('questions and suggestions (the widget-kit seam)', () => {
  it('finds the paragraphs that ask the owner or suggest, labelled in any of the usual ways', () => {
    const answer = 'Outcome: Planned only\n\nThe plan.\n\n**Question:** Build it on the stage or in the chat?\n\nSuggestion: ship the badge first.\n\n- **Recommendation:** keep the card quiet.\n\n```\nQuestion: not this one\n```';
    expect(answerAsks(answer)).toEqual({
      questions: ['Build it on the stage or in the chat?'],
      suggestions: ['ship the badge first.', 'keep the card quiet.'],
    });
    expect(answerAsks('No asks here. A question: is buried.')).toEqual({ questions: [], suggestions: [] });
  });
});

describe('openQuestion: what the card reads, with the chat\'s own parser', () => {
  // Regression: "Home base layout and basebuilding" ended on a Question block, then a Suggestion;
  // the card said Idle and the chat "Done".
  const answer = 'Outcome: Changed · verified · branch base-army (not merged)\n\n- I updated the docs and README.\n\n'
    + 'Question: Should I merge `base-army` into main and commit? Main has other sessions\' uncommitted changes.\n\n'
    + 'Suggestion: At venue 7 the knife hut needs rank 50. Try a venue-7 run.';
  it('finds a Question block anywhere in the answer, a Suggestion after it or not', () => {
    expect(openQuestion(answer)).toBe('Should I merge `base-army` into main and commit? Main has other sessions\' uncommitted changes.');
    expect(openQuestion('**Question:** Stage or chat?\n\n- Stage\n- Chat')).toBe('Stage or chat?');
  });
  it('a Suggestion alone, a question in prose, or one in a code block is none', () => {
    expect(openQuestion('Done.\n\nSuggestion: run it at venue 7.')).toBeNull();
    expect(openQuestion('Shall I merge it?')).toBeNull();
    expect(openQuestion('```\nQuestion: not this\n```')).toBeNull();
    expect(openQuestion(null)).toBeNull();
  });
});
