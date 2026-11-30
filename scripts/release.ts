// Publish the committed changelog entry for the release at main's tip.
import { execFileSync } from 'node:child_process';
import { newerRelease, validRelease, type AppRelease } from '../shared/releaseVersion.ts';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const baseline = 'refs/tags/v0.0.0';
const tip = git('rev-parse', 'HEAD');
if (git('branch', '--show-current') !== 'main' || git('status', '--porcelain')) throw new Error('Release from clean main');
const pkg: AppRelease = JSON.parse(git('show', tip + ':package.json'));
if (!validRelease(pkg) || !pkg.releaseBuild) throw new Error('Invalid release version or build number');
const tag = 'v' + pkg.version;
if (git('log', '-1', '--format=%s', tip) !== 'Release ' + tag) throw new Error('Expected a Release ' + tag + ' commit');
const files = git('diff', '--name-only', tip + '^', tip).split('\n').sort();
if (files.join('\n') !== ['CHANGELOG.md', 'package-lock.json', 'package.json'].join('\n')) throw new Error('Unexpected release commit files');
const lock = JSON.parse(git('show', tip + ':package-lock.json'));
if (lock.version !== pkg.version || lock.packages[''].version !== pkg.version) throw new Error('Lockfile version differs');
git('merge-base', '--is-ancestor', baseline, tip);
const previous: AppRelease = JSON.parse(git('show', tip + '^:package.json'));
if (!newerRelease(pkg, previous)) throw new Error('Release and build numbers must advance');

const notes = git('show', tip + ':CHANGELOG.md').split(/^## /m).slice(1)
  .find(section => section.startsWith('[' + pkg.version + '] - '))?.split('\n').slice(1).join('\n').trim();
if (!notes) throw new Error('Missing changelog entry for ' + tag);

// Check raw identities, including merge parents. Never echo the rejected address.
for (const row of git('log', '--format=%H %ae %ce', baseline + '..' + tip).split('\n')) {
  const [sha, author, committer] = row.split(' ');
  const noreply = /^[^\s@]+@users\.noreply\.github\.com$/i;
  if (!noreply.test(author ?? '') || !noreply.test(committer ?? '')) throw new Error('A GitHub noreply identity is required on ' + sha);
}

const ref = 'refs/tags/' + tag;
if (git('tag', '--list', tag)) {
  if (git('rev-parse', ref + '^{commit}') !== tip) throw new Error(tag + ' already identifies another commit');
} else {
  git('tag', tag, tip);
}
execFileSync('git', ['push', '--atomic', 'origin', tip + ':refs/heads/main', baseline, ref], { stdio: 'inherit' });
execFileSync('gh', ['release', 'create', tag, '--verify-tag', '--latest', '--title', tag, '--notes-file', '-'], {
  input: notes + '\n', stdio: ['pipe', 'inherit', 'inherit'],
});
