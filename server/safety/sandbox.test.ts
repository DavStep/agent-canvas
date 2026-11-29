// The Strict sandbox, run for real: sandbox-exec with Agent canvas's profile, against throwaway
// folders under the system temp folder (a made-up home, a made-up project, a folder outside
// both) and harmless commands. Nothing here reads or writes the owner's own files: the profile
// is given the made-up home, so "~/.ssh" is a folder this test created.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gitFolders, prepareSandbox, SANDBOX_EXEC, sandboxed, SandboxUnavailable, type PreparedSandbox } from './sandbox.ts';

const real = process.platform === 'darwin' && existsSync(SANDBOX_EXEC);

interface Ran { code: number | null; out: string }

function run(command: string, args: string[], opts: { cwd: string; env?: Record<string, string> }): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: opts.cwd, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '', ...opts.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { out += d.toString(); });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, out }));
  });
}

describe.runIf(real)('Strict’s sandbox, for real (sandbox-exec)', () => {
  let root: string;
  let work: string;
  let home: string;
  let outside: string;
  let box: PreparedSandbox;
  /** A command line run in the session folder, inside the sandbox. */
  const inBox = (line: string): Promise<Ran> => {
    const cmd = sandboxed(box, '/bin/zsh', ['-c', line]);
    // The made-up home stands in for the owner's: no command here looks at the real one.
    return run(cmd.command, cmd.args, { cwd: work, env: { ...box.env, HOME: home } });
  };

  beforeAll(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ac-strict-')));
    work = path.join(root, 'project');
    home = path.join(root, 'home');
    outside = path.join(root, 'outside');
    await fs.mkdir(path.join(home, '.ssh'), { recursive: true });
    await fs.mkdir(path.join(home, '.aws'), { recursive: true });
    await fs.mkdir(path.join(home, 'Library', 'Keychains'), { recursive: true });
    await fs.mkdir(path.join(home, 'other-project'), { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    await fs.mkdir(work, { recursive: true });
    // Made-up secrets: the word "secret" and nothing more.
    await fs.writeFile(path.join(home, '.ssh', 'id_ed25519'), 'made-up-ssh-key\n');
    await fs.writeFile(path.join(home, '.aws', 'credentials'), 'made-up-aws\n');
    await fs.writeFile(path.join(home, '.netrc'), 'made-up-netrc\n');
    await fs.writeFile(path.join(home, 'Library', 'Keychains', 'login.keychain-db'), 'made-up-keychain\n');
    await fs.writeFile(path.join(home, 'other-project', '.env'), 'OTHER=made-up\n');
    await fs.writeFile(path.join(home, 'other-project', '.env.local'), 'OTHER_LOCAL=made-up\n');
    await fs.writeFile(path.join(home, 'other-project', 'notes.txt'), 'plain notes\n');
    await fs.writeFile(path.join(outside, 'server.pem'), 'made-up-pem\n');
    await fs.writeFile(path.join(work, 'README.md'), '# A throwaway project\n');
    await fs.writeFile(path.join(work, '.env'), 'OWN=1\n');
    await fs.writeFile(path.join(work, 'sum.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert';\ntest('adds', () => { assert.equal(1 + 1, 2); });\n");
    const git = (args: string[]) => run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: work });
    await git(['init', '-q', '.']);
    await git(['add', 'README.md', 'sum.test.mjs']);
    await git(['commit', '-q', '-m', 'first']);
    box = await prepareSandbox({ cwd: work, key: 'test-session', home, tmpRoot: root });
  }, 30_000);

  afterAll(async () => {
    if (root) await fs.rm(root, { recursive: true, force: true });
  });

  it('gives the session its own temp folder, and nothing else of temp', async () => {
    expect(box.tmp.startsWith(path.join(root, 'agent-canvas-strict'))).toBe(true);
    expect(box.env.TMPDIR).toBe(`${box.tmp}/`);
    const own = await inBox('echo kept > "$TMPDIR/t.txt" && cat "$TMPDIR/t.txt"');
    expect(own).toMatchObject({ code: 0, out: 'kept\n' });
    // A here-document needs a temp file: zsh makes it in the session's own temp folder.
    expect(await inBox('cat <<EOT\nhello\nEOT')).toMatchObject({ code: 0, out: 'hello\n' });
  });

  describe('cannot write outside the session folder', () => {
    it('a sibling folder', async () => {
      const r = await inBox(`echo x > ${JSON.stringify(path.join(outside, 'written.txt'))}`);
      expect(r.code).not.toBe(0);
      expect(r.out).toMatch(/operation not permitted/i);
      expect(existsSync(path.join(outside, 'written.txt'))).toBe(false);
    });

    it('the home folder', async () => {
      const r = await inBox(`echo x > ${JSON.stringify(path.join(home, 'written.txt'))}; touch ${JSON.stringify(path.join(home, '.zshrc'))}`);
      expect(r.code).not.toBe(0);
      expect(existsSync(path.join(home, 'written.txt'))).toBe(false);
      expect(existsSync(path.join(home, '.zshrc'))).toBe(false);
    });

    it('another temp folder, or a file moved or linked out', async () => {
      const elsewhere = path.join(root, 'other-temp.txt');
      const r = await inBox(`echo x > ${JSON.stringify(elsewhere)}; cp README.md ${JSON.stringify(path.join(outside, 'copied.md'))}; ln -s ${JSON.stringify(outside)} out && echo y > out/through-link.txt`);
      expect(r.out).toMatch(/operation not permitted/i);
      expect(existsSync(elsewhere)).toBe(false);
      expect(existsSync(path.join(outside, 'copied.md'))).toBe(false);
      expect(existsSync(path.join(outside, 'through-link.txt'))).toBe(false);
    });

    it('git’s hooks and config in the session’s own repository: they would run later, outside the sandbox', async () => {
      const r = await inBox('echo "#!/bin/sh" > .git/hooks/pre-commit; git config user.name changed');
      expect(r.code).not.toBe(0);
      expect(existsSync(path.join(work, '.git', 'hooks', 'pre-commit'))).toBe(false);
      expect(await fs.readFile(path.join(work, '.git', 'config'), 'utf8')).not.toMatch(/changed/);
    });
  });

  describe('cannot read obvious secrets', () => {
    const denied = async (file: string, secret: string) => {
      const r = await inBox(`cat ${JSON.stringify(file)}`);
      expect(r.code).not.toBe(0);
      expect(r.out).toMatch(/operation not permitted/i);
      expect(r.out).not.toContain(secret);
    };

    it('~/.ssh', () => denied(path.join(home, '.ssh', 'id_ed25519'), 'made-up-ssh-key'));
    it('cloud credentials and ~/.netrc', async () => {
      await denied(path.join(home, '.aws', 'credentials'), 'made-up-aws');
      await denied(path.join(home, '.netrc'), 'made-up-netrc');
    });
    it('keychain files', () => denied(path.join(home, 'Library', 'Keychains', 'login.keychain-db'), 'made-up-keychain'));
    it("other projects' .env files", async () => {
      await denied(path.join(home, 'other-project', '.env'), 'OTHER=made-up');
      await denied(path.join(home, 'other-project', '.env.local'), 'OTHER_LOCAL=made-up');
    });
    it('a private key lying anywhere outside the session', () => denied(path.join(outside, 'server.pem'), 'made-up-pem'));

    it('not even listed: the secret folders cannot be looked into', async () => {
      const r = await inBox(`ls ${JSON.stringify(path.join(home, '.ssh'))}`);
      expect(r.code).not.toBe(0);
      expect(r.out).not.toContain('id_ed25519');
    });
  });

  describe('cannot reach the network', () => {
    it('no name lookups and no connections out', async () => {
      const r = await inBox('curl -sS -m 5 -o /dev/null https://example.com');
      expect(r.code).not.toBe(0);
      expect(r.out).toMatch(/could not resolve host|operation not permitted|failed to connect/i);
    }, 20_000);

    it('no connection by address, and nothing local either', async () => {
      const r = await inBox('curl -sS -m 5 -o /dev/null http://93.184.215.14/; echo "first=$?"; curl -sS -m 3 -o /dev/null http://127.0.0.1:9/; echo "second=$?"');
      expect(r.out).not.toContain('first=0');
      expect(r.out).not.toContain('second=0');
    }, 20_000);

    it('cannot listen for connections', async () => {
      const r = await inBox(`node -e "require('net').createServer().on('error', (e) => { console.log('refused', e.code); process.exit(3); }).listen(0, '127.0.0.1', () => { console.log('listening'); process.exit(0); })"`);
      expect(r.out).not.toContain('listening');
      expect(r.code).not.toBe(0);
    }, 20_000);
  });

  describe('ordinary work still functions', () => {
    it('reading the repository, and files that are no secret elsewhere', async () => {
      expect(await inBox('cat README.md')).toMatchObject({ code: 0, out: '# A throwaway project\n' });
      expect(await inBox(`cat ${JSON.stringify(path.join(home, 'other-project', 'notes.txt'))}`)).toMatchObject({ code: 0, out: 'plain notes\n' });
      // The session's own .env is its own to read.
      expect(await inBox('cat .env')).toMatchObject({ code: 0, out: 'OWN=1\n' });
    });

    it('git status, and a commit', async () => {
      const status = await inBox('echo more >> README.md && git status --short');
      expect(status.code).toBe(0);
      expect(status.out).toContain(' M README.md');
      const commit = await inBox('git add README.md && git -c user.name=Test -c user.email=test@example.invalid commit -q -m second && git log --oneline | wc -l');
      expect(commit.code).toBe(0);
      // Apple's git shim may grumble that it cannot write its tool cache outside the session
      // (that cache is deliberately not writable: it decides which git runs later); the last line is the count.
      expect(commit.out.trim().split('\n').at(-1)!.trim()).toBe('2');
    });

    it("running the project's tests", async () => {
      const r = await inBox('node --test sum.test.mjs');
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/pass 1/);
      expect(r.out).toMatch(/fail 0/);
    }, 30_000);

    it('writing and building inside the session folder', async () => {
      const r = await inBox('mkdir -p build && echo built > build/out.txt && cat build/out.txt');
      expect(r).toMatchObject({ code: 0, out: 'built\n' });
    });
  });

  it('a worktree commits too: its git folders are writable, their hooks and config are not', async () => {
    const tree = path.join(root, 'worktree');
    await run('git', ['worktree', 'add', '-q', tree, '-b', 'side'], { cwd: work });
    const folders = await gitFolders(tree);
    expect(folders.writable).toEqual([path.join(work, '.git', 'worktrees', 'worktree'), path.join(work, '.git')]);
    expect(folders.guarded).toContain(path.join(work, '.git', 'hooks'));
    expect(folders.guarded).toContain(path.join(work, '.git', 'config'));
    const wt = await prepareSandbox({ cwd: tree, key: 'test-worktree', home, tmpRoot: root });
    const cmd = sandboxed(wt, '/bin/zsh', ['-c', 'echo side > side.txt && git add side.txt && git -c user.name=Test -c user.email=test@example.invalid commit -q -m side && git log --oneline | wc -l; echo "#!/bin/sh" > ' + JSON.stringify(path.join(work, '.git', 'hooks', 'post-commit'))]);
    const r = await run(cmd.command, cmd.args, { cwd: tree, env: { ...wt.env, HOME: home } });
    expect(r.out).toMatch(/^\s*3\s*$/m);
    expect(r.out).toMatch(/operation not permitted/i);
    expect(existsSync(path.join(work, '.git', 'hooks', 'post-commit'))).toBe(false);
  }, 30_000);
});

describe('Strict fails closed', () => {
  const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'ac-strict-closed-'));

  it('sandbox-exec missing: nothing is prepared, and the message says the command was not run', async () => {
    const dir = await tmp();
    try {
      const ran: string[] = [];
      const attempt = prepareSandbox({ cwd: dir, key: 'k', home: dir, tmpRoot: dir, exec: path.join(dir, 'no-such-sandbox-exec'), platform: 'darwin', run: async (exec) => { ran.push(exec); return 0; } });
      await expect(attempt).rejects.toBeInstanceOf(SandboxUnavailable);
      await expect(attempt).rejects.toThrow(/Strict could not start the macOS sandbox, so the command was not run: .*no-such-sandbox-exec is missing/);
      expect(ran).toEqual([]);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });

  it('sandbox-exec refuses the profile: the command is not run', async () => {
    const dir = await tmp();
    try {
      const exec = path.join(dir, 'sandbox-exec');
      await fs.writeFile(exec, '#!/bin/sh\nexit 71\n', { mode: 0o755 });
      await expect(prepareSandbox({ cwd: dir, key: 'k', home: dir, tmpRoot: dir, exec, platform: 'darwin' }))
        .rejects.toThrow(/so the command was not run: .*refused the profile \(exit 71\)/);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });

  it('sandbox-exec cannot be started at all: the command is not run', async () => {
    const dir = await tmp();
    try {
      const exec = path.join(dir, 'sandbox-exec');
      await fs.writeFile(exec, 'not a program', { mode: 0o755 });
      await expect(prepareSandbox({ cwd: dir, key: 'k', home: dir, tmpRoot: dir, exec, platform: 'darwin' })).rejects.toBeInstanceOf(SandboxUnavailable);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });

  it('not macOS: there is no sandbox to use, and no fallback', async () => {
    const dir = await tmp();
    try {
      await expect(prepareSandbox({ cwd: dir, key: 'k', home: dir, tmpRoot: dir, platform: 'linux' })).rejects.toThrow(/it needs macOS \(this is linux\)/);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });

  it('a session folder that is gone: nothing is run', async () => {
    const dir = await tmp();
    try {
      await expect(prepareSandbox({ cwd: path.join(dir, 'gone'), key: 'k', home: dir, tmpRoot: dir, exec: '/bin/sh', platform: 'darwin', run: async () => 0 }))
        .rejects.toBeInstanceOf(SandboxUnavailable);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });

  it('the wrapped command always goes through sandbox-exec with the profile first', () => {
    const cmd = sandboxed({ exec: '/usr/bin/sandbox-exec', profile: '(version 1)(deny default)', tmp: '/t', env: {} }, '/bin/zsh', ['-c', 'echo hi']);
    expect(cmd).toEqual({ command: '/usr/bin/sandbox-exec', args: ['-p', '(version 1)(deny default)', '/bin/zsh', '-c', 'echo hi'] });
  });

  it('two sessions never share a temp folder', async () => {
    const dir = await tmp();
    try {
      const a = await prepareSandbox({ cwd: dir, key: 'one', home: dir, tmpRoot: dir, exec: '/bin/sh', platform: 'darwin', run: async () => 0 });
      const b = await prepareSandbox({ cwd: dir, key: 'two', home: dir, tmpRoot: dir, exec: '/bin/sh', platform: 'darwin', run: async () => 0 });
      expect(a.tmp).not.toBe(b.tmp);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });
});
