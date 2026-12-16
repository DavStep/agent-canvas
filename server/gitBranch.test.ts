import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitBranchOf } from './gitBranch.ts';

function tmp(): string { return fs.mkdtempSync(path.join(os.tmpdir(), 'git-branch-')); }

describe('gitBranchOf', () => {
  it('reads the branch from a repository HEAD, from a subfolder too', () => {
    const repo = tmp();
    fs.mkdirSync(path.join(repo, '.git'));
    fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/feature/station-pass\n');
    fs.mkdirSync(path.join(repo, 'src', 'deep'), { recursive: true });
    expect(gitBranchOf(repo, 1)).toBe('feature/station-pass');
    expect(gitBranchOf(path.join(repo, 'src', 'deep'), 1)).toBe('feature/station-pass');
  });

  it('follows a worktree .git file and refreshes after the cache expires', () => {
    const root = tmp();
    const gitDir = path.join(root, 'main', '.git', 'worktrees', 'wt');
    fs.mkdirSync(gitDir, { recursive: true });
    fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/fix/cards\n');
    const wt = path.join(root, 'wt');
    fs.mkdirSync(wt);
    fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${gitDir}\n`);
    expect(gitBranchOf(wt, 1000)).toBe('fix/cards');
    fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
    expect(gitBranchOf(wt, 2000)).toBe('fix/cards');
    expect(gitBranchOf(wt, 7000)).toBe('main');
  });

  it('gives null for a detached HEAD or outside git', () => {
    const repo = tmp();
    fs.mkdirSync(path.join(repo, '.git'));
    fs.writeFileSync(path.join(repo, '.git', 'HEAD'), '0123456789abcdef0123456789abcdef01234567\n');
    expect(gitBranchOf(repo, 1)).toBeNull();
    expect(gitBranchOf('', 1)).toBeNull();
  });
});
