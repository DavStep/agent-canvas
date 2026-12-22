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

  it('notes written after the checks leave them standing; code written after them does not', () => {
    const ok = (text: string): TurnStep => ({ kind: 'edit', text, ok: true });
    // The project asks for a knowledge entry before finishing: it comes after the tests.
    expect(turnFacts([edit(), run('npm test'), ok('/p/.agent-canvas/knowledge/a-lesson.md')]).checked).toBe(true);
    expect(turnFacts([edit(), run('npm test'), ok('/Users/x/.claude/projects/p/memory/note.md')]).checked).toBe(true);
    expect(turnFacts([edit(), tool('mcp__canvas_browser__app_verify'), ok('/Users/x/.agent-canvas/artifacts/s/walkthrough.json')]).checked).toBe(true);
    expect(turnFacts([edit(), run('npm test'), run("cat > .agent-canvas/knowledge/x.md <<'EOF'\n---\ntitle: sed -i is fine\n---\nEOF")]).checked).toBe(true);
    expect(turnFacts([edit(), run('npm test'), run("cat >> docs/releases.md <<'EOF'\nAlso check cards.\nEOF")]).checked).toBe(true);
    expect(turnFacts([edit(), run('npm test'), run("sed -i '' 's/a/b/' CHANGELOG.md")]).checked).toBe(true);
    expect(turnFacts([edit(), run('npm test'), run('npm version 0.3.18 --no-git-tag-version'), run('git commit -qam "Release 0.3.18"')]).checked).toBe(true);
    expect(turnFacts([edit(), run('npm test'), run("cat > /tmp/verify-dock/verify.sh <<'EOF'\necho hi\nEOF")]).checked).toBe(true);
    // Code after the checks, or a write whose file cannot be told, still undoes them.
    expect(turnFacts([edit(), run('npm test'), ok('/p/web/src/a.ts')]).checked).toBe(false);
    expect(turnFacts([edit(), run('npm test'), ok('/tmp/ac-clone/web/src/a.ts')]).checked).toBe(false);
    expect(turnFacts([edit(), run('npm test'), ok('/p/notes.md\n/p/web/src/a.ts')]).checked).toBe(false);
    expect(turnFacts([edit(), run('npm test'), run("cat > x.ts <<'EOF'\nconst a = 1;\nEOF")]).checked).toBe(false);
    expect(turnFacts([edit(), run('npm test'), run("sed -i '' 's/a/b/' a.md web/src/a.ts")]).checked).toBe(false);
    expect(turnFacts([edit(), run('npm test'), run("sed -i '' 's/a/b/' web/src/a.ts a.md")]).checked).toBe(false);
    expect(turnFacts([edit(), run('npm test'), run('sed -i s/a/b/ a.md')]).checked).toBe(false);
    expect(turnFacts([edit(), run('npm test'), run('git apply x.patch')]).checked).toBe(false);
    // Notes alone are a change; with no check, unchecked; with one anywhere, checked.
    expect(turnFacts([ok('/p/docs/a.md')])).toEqual({ changed: true, checked: false });
    expect(turnFacts([run('npm test'), ok('/p/docs/a.md')])).toEqual({ changed: true, checked: true });
  });

  it('reading git lands nothing', () => {
    expect(turnFacts([run('git tag --sort=-v:refname | head -3')]).changed).toBe(false);
    expect(turnFacts([run('git tag -l "v0.*"')]).changed).toBe(false);
    expect(turnFacts([run('git tag | tail -1')]).changed).toBe(false);
    expect(turnFacts([run('git merge-base --is-ancestor a main && echo on main')]).changed).toBe(false);
    expect(turnFacts([run('git tag v0.3.18')]).changed).toBe(true);
    expect(turnFacts([run('git tag -a v0.3.18 -m x')]).changed).toBe(true);
    expect(turnFacts([run('git merge --ff-only feat/x')]).changed).toBe(true);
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

describe('assignment verification', () => {
  const helper = (target: string) => `/bin/zsh -lc 'export D="$AGENT_CANVAS_ARTIFACTS/inbox/perf" W="$PWD/.claude/worktrees/test"
export T=/private/tmp/measure.Abc123
cat > "$T/${target}" <<'"'PY'
d = os.environ['D']
print("npm test")
PY
git status -sb'`;
  it('keeps the last pass through temporary artifact helpers and a fast-forward only', () => {
    const checked = [edit(), run('set -e; cd "$W"; npm test -- --maxWorkers=3 > "$D/tests.log" 2>&1; tail -9 "$D/tests.log"')];
    const report = helper('report.py');
    expect(turnFacts([...checked, run(report), run('git merge --ff-only work'), run(helper('finish.py'))]).checked).toBe(true);
    for (const cmd of [report.replace('export T=', 'export X='), report.replace('/private/tmp/', '/project/'),
      report.replace('$AGENT_CANVAS_ARTIFACTS', '$PWD'), report.replace("os.environ['D']", "'app'"), helper('../app.py'), helper('src/app.py'),
      report + '\ncat > app.ts', report.split('\nPY')[0]!]) {
      expect(turnFacts([...checked, run(cmd)]).checked, cmd).toBe(false);
    }
    expect(turnFacts([...checked, edit('/repo/.claude/worktrees/topic/app.ts')]).checked).toBe(false);
    expect(turnFacts([edit(), run(report)]).checked).toBe(false);
  });

  it('requires an actual successful check even on a verification-only retry', () => {
    expect(turnFacts([run('npm test')])).toEqual({ changed: false, checked: true });
    for (const text of ['echo "npm test"', 'npm test || true', 'npm test; echo tests:$?', 'npm test | tail -2', 'cat > notes.md <<EOF\nnpm test\nEOF']) {
      expect(turnFacts([edit(), run(text)]).checked, text).toBe(false);
    }
    expect(turnFacts([edit(), run('npm test'), run('npm test', false), tool('browser_walkthrough')]).checked).toBe(false);
    expect(turnFacts([edit(), run('npm test', false), run('npm test')]).checked).toBe(true);
  });
});

describe('captured checks and session-local verification helpers', () => {
  const folder = '/home/user/.agent-canvas/artifacts/session/results';
  const logged = `/bin/zsh -lc "cd project; out='${folder}'; (cd ../plugin && npm run typecheck && npm test) > \\""'$out/tests.log" 2>&1; result=$?; tail -22 "$out/tests.log"; exit $result'`;
  const helper = `/bin/zsh -lc "cd project; out='${folder}'
cat > \\""'$out/guide.py" <<'"'PY'
print("helper")
PY
cat > \\""'$out/run.sh" <<'"'SH'
echo run
SH
bash "$out/run.sh"'`;

  it('respects an exit code saved before tail and keeps complete session helper exports separate from product edits', () => {
    expect(turnFacts([edit(), run(logged), run(helper)]).checked).toBe(true);
    for (const invalid of [logged.replace('exit $result', 'exit 0'), logged.replace('exit $result', 'exit $other'),
      logged.replace('&& npm test', '; npm test'), logged.replace('npm test', 'npm test || true')]) {
      expect(turnFacts([edit(), run(invalid)]).checked).toBe(false);
    }
    for (const write of [helper.replace('guide.py','../guide.py'), helper.replace(folder, '/checkout'),
      helper.replace('run.sh','run.ts'), helper.slice(0, -30), helper.replace('PY\ncat', 'PY\nout=/checkout\ncat'),
      helper + '\ncat > src/widget.ts']) {
      expect(turnFacts([edit(), run(logged), run(write)]).checked).toBe(false);
    }
    for (const status of [false, null]) expect(turnFacts([run('npm test'), run(logged, status)]).checked).toBe(false);
  });

  it('requires a directly executed session verification script, successful after the last edit', () => {
    const exec = `/bin/zsh -lc "exec node '${folder}/verify.mjs'"`;
    expect(turnFacts([edit(), run(exec)]).checked).toBe(true);
    for (const steps of [[run(exec, false)], [run(exec, null)], [run(exec), edit()], [run(exec.replace('exec', 'echo'))],
      [run(exec.replace('verify', 'write-report'))], [run(exec.replace('mjs\'', "mjs'; echo ok"))]]) {
      expect(turnFacts(steps).checked).toBe(false);
    }
  });
});
