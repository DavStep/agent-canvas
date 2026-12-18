// Local only. Scan the committed snapshot and every outgoing change, including files removed
// after an earlier outgoing commit. Keep raw scanner output out of terminals and CI logs.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INTEGRATION_BRANCH } from '../shared/integrationBranch.ts';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const tip = git('rev-parse', 'HEAD');
const base = git('rev-parse', 'refs/remotes/origin/' + INTEGRATION_BRANCH);
git('merge-base', '--is-ancestor', base, tip);
const range = base + '..' + tip;
const tmp = mkdtempSync(join(tmpdir(), 'canvas-privacy-'));
try {
  const archive = join(tmp, 'snapshot.tar');
  git('archive', '--format=tar', '--output=' + archive, tip);
  const tree = join(tmp, 'tree');
  mkdirSync(tree);
  execFileSync('tar', ['-xf', archive, '-C', tree]);
  rmSync(archive);
  const scans = [['dir', tree]];
  if (base !== tip) {
    scans.push(['git', '--log-opts=' + range, '.']);
    for (const line of git('log', '--format=%H%x09%ae%x09%ce', range).split('\n')) {
      const [sha, ...emails] = line.split('\t');
      if (emails.length !== 2 || emails.some(email => !/^[^\s@]+@users\.noreply\.github\.com$/i.test(email))) {
        throw new Error('Check author and committer at ' + sha);
      }
    }
  }
  for (const args of scans) {
    const report = join(tmp, 'findings.json');
    try {
      execFileSync('gitleaks', [...args, '--redact=100', '--no-banner', '--report-format=json', '--report-path=' + report], { stdio: 'ignore' });
    } catch {
      let locations = '';
      try {
        const hits = JSON.parse(readFileSync(report, 'utf8'));
        locations = hits.map((hit: { File: string; StartLine: number; RuleID: string }) =>
          JSON.stringify([hit.File, hit.StartLine, hit.RuleID])).join('\n');
      } catch { /* No report if the scanner could not run. */ }
      throw new Error(locations || 'Gitleaks scan failed. Check the local Gitleaks 8 installation.');
    }
  }
  console.log('Privacy checks passed for ' + range);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
