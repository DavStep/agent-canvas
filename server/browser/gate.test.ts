import { describe, expect, it } from 'vitest';
import { gateLaunch, gateNavigation, gatePageNavigation, gateScript, insideRoots, isLoopbackHost, parseAddress, taskHosts } from './gate.ts';

const none = { task: new Set<string>(), allowed: new Set<string>() };
const url = (s: string): URL => new URL(s);

describe('loopback hosts', () => {
  it('are this Mac only', () => {
    for (const h of ['localhost', 'LOCALHOST', 'app.localhost', 'localhost.', '127.0.0.1', '127.8.9.10', '::1', '[::1]']) expect(isLoopbackHost(h), h).toBe(true);
    for (const h of ['localhost.evil.com', 'evil-localhost', '127.0.0.1.nip.io', '128.0.0.1', '10.0.0.1', '192.168.1.4', '0.0.0.0', '127.0.0.256', 'example.com', '']) expect(isLoopbackHost(h), h).toBe(false);
  });
});

describe('parseAddress', () => {
  it('reads a bare host as the Browser tab does', () => {
    const local = parseAddress('localhost:5173/settings');
    expect(local.ok && local.url.href).toBe('http://localhost:5173/settings');
    const site = parseAddress(' example.com/docs ');
    expect(site.ok && site.url.href).toBe('https://example.com/docs');
  });

  it('opens only http and https, and no address that carries a password', () => {
    for (const bad of ['', 'file:///etc/passwd', 'chrome://settings', 'javascript://x', 'data://text/html,hi', 'view-source://localhost', 'https://owner:secret@example.com/']) {
      expect(parseAddress(bad).ok, bad).toBe(false);
    }
    expect(parseAddress('about:blank').ok).toBe(true);
  });
});

describe('taskHosts', () => {
  it('finds the sites a task names, and not its file names', () => {
    const hosts = taskHosts('Check https://Docs.Example.com/guide?x=1 and compare with playwright.dev. Edit index.html, main.ts and web/src/app.css; mail me@corp.io');
    expect([...hosts].sort()).toEqual(['docs.example.com', 'playwright.dev']);
  });
});

describe('gateNavigation', () => {
  it('opens loopback at every level without asking', () => {
    for (const level of ['strict', 'auto', 'turbo'] as const) {
      for (const a of ['http://localhost:5173/', 'http://127.0.0.1:8080/x', 'http://[::1]:3000/', 'about:blank']) {
        expect(gateNavigation(level, url(a), none).kind, `${level} ${a}`).toBe('allow');
      }
    }
  });

  it('asks the owner for every other site in Strict, with no "always"', () => {
    const named = { task: new Set(['example.com']), allowed: new Set(['example.com']) };
    const v = gateNavigation('strict', url('https://example.com/a'), named);
    expect(v.kind).toBe('ask');
    if (v.kind !== 'ask') return;
    expect(v.alwaysLabel).toBeNull();
    expect(v.remember).toBeNull();
    expect(v.detail).toContain('https://example.com/a');
  });

  it('in Auto opens what the task names or the owner allowed, and asks about the rest', () => {
    expect(gateNavigation('auto', url('https://example.com/a'), { task: new Set(['example.com']), allowed: new Set() }).kind).toBe('allow');
    expect(gateNavigation('auto', url('https://example.com/a'), { task: new Set(), allowed: new Set(['example.com']) }).kind).toBe('allow');
    // A sub-domain or a look-alike is another site.
    const v = gateNavigation('auto', url('https://evil.example.com/'), { task: new Set(['example.com']), allowed: new Set() });
    expect(v).toMatchObject({ kind: 'ask', remember: 'evil.example.com', alwaysLabel: 'evil.example.com, for this session' });
  });

  it('never asks in Turbo, and refuses what is not a web page at every level', () => {
    expect(gateNavigation('turbo', url('https://anything.example/'), none).kind).toBe('allow');
    for (const level of ['strict', 'auto', 'turbo'] as const) expect(gateNavigation(level, url('file:///etc/passwd'), none).kind).toBe('refuse');
  });
});

describe('gatePageNavigation', () => {
  it('never asks: what the owner would be asked about is stopped', () => {
    expect(gatePageNavigation('strict', url('http://localhost:3000/next'), none)).toBe(true);
    expect(gatePageNavigation('strict', url('https://example.com/'), none)).toBe(false);
    expect(gatePageNavigation('auto', url('https://example.com/'), none)).toBe(false);
    expect(gatePageNavigation('auto', url('https://example.com/'), { task: new Set(['example.com']), allowed: new Set() })).toBe(true);
    expect(gatePageNavigation('turbo', url('https://example.com/'), none)).toBe(true);
    expect(gatePageNavigation('strict', url('about:blank'), none)).toBe(true);
    expect(gatePageNavigation('strict', url('file:///etc/passwd'), none)).toBe(false);
  });
});

describe('gateScript', () => {
  const page = 'http://localhost:5173/app';
  it('leaves Claude Code to ask by its own permission mode', () => {
    for (const level of ['strict', 'auto', 'turbo'] as const) expect(gateScript(level, 'claude', page, '1+1', new Set()).kind).toBe('allow');
  });

  it('stands in for Codex and ACP: Turbo runs, Strict asks each time, Auto once per origin', () => {
    for (const provider of ['codex', 'acp'] as const) {
      expect(gateScript('turbo', provider, page, '1+1', new Set()).kind).toBe('allow');
      const strict = gateScript('strict', provider, page, 'document.title', new Set(['localhost:5173']));
      expect(strict).toMatchObject({ kind: 'ask', remember: null, alwaysLabel: null });
      const auto = gateScript('auto', provider, page, 'document.title', new Set());
      expect(auto).toMatchObject({ kind: 'ask', remember: 'localhost:5173' });
      if (auto.kind === 'ask') expect(auto.detail).toContain('document.title');
      expect(gateScript('auto', provider, page, 'document.title', new Set(['localhost:5173'])).kind).toBe('allow');
      expect(gateScript('auto', provider, 'http://localhost:9999/', 'document.title', new Set(['localhost:5173'])).kind).toBe('ask');
    }
  });
});

describe('insideRoots', () => {
  it('holds uploads to the given folders', () => {
    const roots = ['/work/project', '/data/artifacts/s1'];
    expect(insideRoots('/work/project/fixtures/a.png', roots)).toBe(true);
    expect(insideRoots('/data/artifacts/s1/browser/shot.png', roots)).toBe(true);
    expect(insideRoots('/work/project-other/a.png', roots)).toBe(false);
    expect(insideRoots('/work/project/../secrets/id_rsa', roots)).toBe(false);
    expect(insideRoots('/Users/me/.ssh/id_rsa', roots)).toBe(false);
  });
});

describe('gateLaunch', () => {
  it('opens the installed app as a demo at every level', () => {
    for (const level of ['strict', 'auto', 'turbo'] as const) expect(gateLaunch(level, 'installed', null, '/work/project').kind).toBe('allow');
  });

  it('launches a build only from the session\'s own checkout, and asks first in Strict', () => {
    expect(gateLaunch('auto', 'dev', '/work/project', '/work/project').kind).toBe('allow');
    expect(gateLaunch('auto', 'packaged', '/work/project', '/work/project/web').kind).toBe('allow');
    expect(gateLaunch('turbo', 'dev', '/work/other', '/work/project').kind).toBe('refuse');
    expect(gateLaunch('auto', 'dev', '/work/project-2', '/work/project').kind).toBe('refuse');
    expect(gateLaunch('auto', 'dev', null, '/work/project').kind).toBe('refuse');
    expect(gateLaunch('strict', 'dev', '/work/project', '/work/project')).toMatchObject({ kind: 'ask', alwaysLabel: null, remember: null });
  });
});
