import { describe, expect, it } from 'vitest';
import type { ApprovalInfo } from '../../../shared/approvalInfo.ts';
import { explainApproval } from './explainApproval.ts';

function explain(command: string, details: Partial<ApprovalInfo> = {}) {
  return explainApproval(
    {
      kind: 'approval',
      at: 0,
      id: 'a',
      title: 'Allow this?',
      detail: '',
      status: 'pending',
      alwaysLabel: null,
      toolItemId: null,
      info: { kind: 'command', command, cwd: '/work', ...details },
    },
    null,
    '/work'
  );
}

describe('describing an approval without running it', () => {
  it('reports literal effects and leaves arbitrary script behavior unknown', () => {
    const code = "cat > /tmp/sample.mjs <<'DATA'\n// git push; rm input\nDATA\nnode /tmp/sample.mjs";
    const result = explain(code);
    expect(result).toMatchObject({
      command: code,
      outside: ['/tmp/sample.mjs'],
      risk: 'Review',
      network: 'Unknown',
      uncertain: true,
    });
    expect(result.summary).toBe('Write the supplied file to /tmp/sample.mjs, then run it with Node.js.');
    expect(explain(code + '; rm /tmp/sample.mjs').risk).toBe('High');
  });
  it('identifies pipes, redirects, and workspace boundaries', () => {
    expect(explain('cat notes | tee ../work-old/copy')).toMatchObject({
      network: 'No',
      outside: ['/work-old/copy'],
      risk: 'Review',
    });
    expect(explain('cat notes > copy')).toMatchObject({ risk: 'Low', outside: [] });
    expect(explain('cd /tmp; cat a > b').uncertain).toBe(true);
    expect(explain('git status --short')).toMatchObject({ risk: 'Low', network: 'No' });
  });
  it('inspects known script definitions and their lifecycle hooks', () => {
    expect(explain('npm run test', { scripts: { test: 'vitest run' } })).toMatchObject({
      risk: 'Low',
      summary: expect.stringContaining('vitest run'),
    });
    expect(explain('npm test', { scripts: { test: 'vitest run', posttest: 'git push' } }).risk).toBe('High');
    expect(explain('npm test > /tmp/log', { scripts: { test: 'vitest run' } }).risk).toBe('Review');
    expect(explain('npm run missing').summary).toContain('definition unavailable');
  });
  it.each([
    'npm install package',
    'npx some-tool',
    'git -C /tmp/project push',
    'rm old',
    'sudo ls',
    'kill 123',
    'launchctl list',
  ])('flags %s for high risk', (cmd) => {
    expect(explain(cmd).risk).toBe('High');
  });
  it('reports network access, missing evidence and exact provider wording', () => {
    expect(explain('curl https://example.org -o /tmp/result')).toMatchObject({
      risk: 'Review',
      network: 'Yes',
      outside: ['/tmp/result'],
    });
    expect(explain('custom-command', { reason: 'Collect a sample.' })).toMatchObject({
      summary: 'Collect a sample.',
      reason: 'Collect a sample.',
      network: 'Unknown',
    });
    expect(explain('custom-command').reason).toBeUndefined();
    expect(explain('mv a /tmp/b').outside).toEqual(['/tmp/b']);
  });
});
