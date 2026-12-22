import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { claudeModels, claudeResolver } from './runtime.ts';
import { FakeSdk } from './fakeSdk.ts';
import { ClaudeEngine } from './engine.ts';
import { discoveredCatalog } from '../../../shared/modelPolicy.ts';

it('resolves wire ids without guessing from aliases or inventing effort levels', () => {
  const alias = { value: 'moving', description: '', displayName: 'Future', supportsEffort: true, supportedEffortLevels: ['low' as const] };
  const exact = { ...alias, resolvedModel: 'unfamiliar-wire' };
  expect(discoveredCatalog('claude', claudeModels([alias, exact, { ...exact, value: 'default' },
    { ...exact, resolvedModel: 'disabled', supportsEffort: false },
    { ...exact, resolvedModel: 'unknown', supportedEffortLevels: undefined },
    { ...alias, value: 'claude-fixture-99' },
  ]))).toEqual([{ model: 'unfamiliar-wire', label: 'Future', efforts: ['low'] },
    { model: 'claude-fixture-99', label: 'Fixture 99', efforts: ['low'] }]);
});

it('tracks runtime replacement, reads without prompting, and launches the exact future pair', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'claude-runtime-'));
  const env = { HOME: home, PATH: home };
  const cli = path.join(home, 'claude');
  const bundled = path.join(home, 'bundled');
  const fixture = (file: string, version: string, email = 'owner@example.com') =>
    fs.writeFile(file, `#!/bin/sh
if [ "$1" = --version ]; then echo '${version} (Claude Code)'
elif [ "$1 $2 $3" = 'auth status --json' ]; then echo '{"loggedIn":true,"email":"${email}"}'
else exit 3
fi
`, { mode: 0o755 });
  const sdk = new FakeSdk();
  const resolveClaude = claudeResolver(env, bundled);
  const engine = new ClaudeEngine({ sdk, env, resolveClaude, claudeHome: home });
  try {
    await fixture(bundled, '3.0.9');
    await fixture(cli, '3.0.8');
    expect((await resolveClaude()).path).toBe(await fs.realpath(bundled));
    expect((await engine.options(undefined, true)).models).toEqual([]);
    const newer = path.join(home, 'updated');
    await fixture(newer, '3.0.10');
    await fs.unlink(cli);
    await fs.symlink(newer, cli);
    const model = 'provider-future';
    sdk.models.push({ value: 'rolling', resolvedModel: model, displayName: 'Next', description: '', supportsEffort: true, supportedEffortLevels: ['xhigh'] });
    const options = await engine.options(undefined, true);
    expect(options.models).toMatchObject([{ id: model, efforts: ['xhigh'] }]);
    expect(sdk.last.options).toMatchObject({ pathToClaudeCodeExecutable: await fs.realpath(newer), env, persistSession: false,
      tools: [], strictMcpConfig: true, settings: { disableAllHooks: true } });
    expect(sdk.queries.every(q => q.closed && !q.prompts.length)).toBe(true);
    const id = await engine.start({ provider: 'claude', cwd: home, model, effort: 'xhigh', mode: null, text: 'fixture', images: [] });
    const running = sdk.last;
    expect(running.options).toMatchObject({ pathToClaudeCodeExecutable: await fs.realpath(newer), model, effort: 'xhigh' });
    await fixture(newer, '3.0.11', 'changed@example.com');
    await expect(engine.options(undefined, true)).rejects.toThrow(/verify/);
    expect(engine.owned().has(id)).toBe(true);
    expect(running.closed).toBe(false);
  } finally {
    await engine.stop();
    await fs.rm(home, { recursive: true, force: true });
  }
});
