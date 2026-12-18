import { describe, expect, it } from 'vitest';
import { refusal, scanText } from './scan.ts';

// Fake secrets are assembled at run time, so no literal in this public file looks like a real one.
const j = (...parts: string[]): string => parts.join('');
const repo = { inRepo: true };
const app = { inRepo: false };

describe('scanText: secrets', () => {
  const cases: [string, string][] = [
    ['a private key block', j('-----BEGIN ', 'OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\n-----END OPENSSH PRIVATE KEY-----')],
    ['an RSA private key block', j('-----BEGIN RSA ', 'PRIVATE KEY-----')],
    ['an Anthropic key', j('use sk-', 'ant-api03-', 'Q'.repeat(30))],
    ['an OpenAI key', j('key sk-', 'proj-', 'Ab3'.repeat(10))],
    ['an AWS access key', j('AKIA', 'ABCDEFGHIJKLMNOP')],
    ['a GitHub token', j('token gh', 'p_', 'a1B2'.repeat(9))],
    ['a fine-grained GitHub token', j('github_', 'pat_', '11AAAA'.repeat(8))],
    ['a Slack token', j('xox', 'b-1234567890-abcdefghij')],
    ['a Google key', j('AI', 'za', 'S'.repeat(35))],
    ['a Stripe key', j('sk_', 'live_', 'x9'.repeat(12))],
    ['a JWT', j('eyJ', 'hbGciOiJIUzI1NiJ9', '.eyJ', 'zdWIiOiIxMjM0NTY3ODkwIn0', '.', 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U')],
    ['a bearer header', j('Authorization: Bearer ', 'abcDEF123456ghiJKL789012')],
    ['a password in a URL', j('postgres://admin:', 'pa55word', '@db.internal:5432/app')],
    ['an .env assignment', j('OPENAI_API', '_KEY=', 'abc123def456')],
    ['an exported secret', j('export DB_PASS', 'WORD="', 'S3cure!pass"')],
    ['a password field', j('the password: ', 'Hunter2Hunter2')],
    ['a high-entropy string', j('token is ', 'Zk3Qm9Lp', '2Rt7Xw4B', 'n8Vc1Hy6', 'Ju5Ds0Fg')],
  ];
  for (const [name, text] of cases) {
    it(`refuses ${name}`, () => {
      const f = scanText(text, app);
      expect(f, name).not.toBeNull();
      expect(f!.kind).toBe('secret');
    });
  }

  it('says where and what, never the value', () => {
    const secret = j('ghp', '_', 'Z9y8'.repeat(9));
    const f = scanText(`line one\nuse ${secret} here`, app)!;
    expect(f.line).toBe(2);
    const text = refusal(f);
    expect(text).toMatch(/^Refused: line 2 contains a GitHub token\./);
    expect(text).not.toContain(secret);
  });

  it('lets placeholders, references and ordinary prose through', () => {
    const fine = [
      'API_KEY=<your key>',
      'OPENAI_API_KEY=$OPENAI_API_KEY',
      'export GITHUB_TOKEN=${GITHUB_TOKEN}',
      'SECRET_KEY=',
      'DB_PASSWORD=changeme',
      'const key = process.env.API_KEY',
      'The token: read it from the keychain, never from a file.',
      'Passwords go in the keychain; a password: field in a form is fine to mention.',
      'Fixed in commit 4806e4f1c2b9a8d7e6f5a4b3c2d1e0f9a8b7c6d5 on main.',
      'sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      'Run `npm run update-app` from the main checkout.',
      'web/src/components/session/SessionCardHeaderWithLongName.tsx is the card.',
    ];
    for (const text of fine) expect(scanText(text, repo), text).toBeNull();
  });
});

describe('scanText: personal details', () => {
  it('refuses an email address, but not a no-reply or example one', () => {
    expect(scanText(j('ping owner', '@', 'gmail.com'), app)?.kind).toBe('personal');
    expect(scanText('Co-Authored-By: Claude <noreply@anthropic.com>', app)).toBeNull();
    expect(scanText('mail dev@example.com', app)).toBeNull();
  });

  it("refuses the owner's own words, whole and ignoring case", () => {
    const ctx = { inRepo: false, personal: ['jdoe', 'Jane Doe', '/Users/jdoe'] };
    expect(scanText('Ask JDOE first', ctx)?.kind).toBe('personal');
    expect(scanText('jane doe prefers tabs', ctx)?.kind).toBe('personal');
    expect(scanText('the file in /Users/jdoe/x', ctx)?.kind).toBe('personal');
    expect(scanText('jdoes is another word', ctx)).toBeNull();
    // Words too short to mean anything are ignored.
    expect(scanText('a b c', { inRepo: false, personal: ['a', ''] })).toBeNull();
  });
});

describe('scanText: machine-local paths', () => {
  const local = ['see /Users/someone/Documents/app', 'in /home/someone/app', 'shots in /tmp/verify/x.png', '/private/var/folders/x', 'C:\\Users\\someone\\app'];
  it('refuses them in a repository store', () => {
    for (const text of local) expect(scanText(text, repo)?.kind, text).toBe('path');
  });
  it('allows them in the app-data store, which is never published', () => {
    for (const text of local) expect(scanText(text, app), text).toBeNull();
  });
  it('allows project-relative and home-relative paths', () => {
    expect(scanText('web/src/theme.css and ~/.codex/skills/x/SKILL.md', repo)).toBeNull();
  });
  it('explains the refusal', () => {
    expect(refusal(scanText('open /Users/someone/x', repo)!)).toContain('machine-local absolute path');
  });
});
