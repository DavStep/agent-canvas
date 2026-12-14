import { expect, it, vi } from 'vitest';
import { SettingsFile } from '../server/settingsFile.ts';
import { FakeAppServer } from '../server/engines/codex/fakeAppServer.ts';
import { CodexEngine } from '../server/engines/codex/engine.ts';
import { AcpEngine } from '../server/engines/acp/engine.ts';
import { AcpRecords } from '../server/engines/acp/records.ts';
import { projectChoices } from '../server/agent/projectChoices.ts';
import type { AcpAgentConfig } from '../shared/acp.ts';
import type { ProviderOptions } from '../shared/bridge.ts';
import { modelOptions, withSavedEffort } from './modelOptions.ts';

it('does not combine a previous model with the next model’s thinking level', () => {
  const saved = { model: 'sonnet', effort: 'low' };
  const previous = { provider: 'claude' as const, model: 'opus' };
  expect(withSavedEffort(previous, saved)).toBe(previous);
  const matching = { ...previous, model: 'sonnet' };
  expect(withSavedEffort(matching, saved)).toMatchObject(saved);
  const observed = { ...matching, effort: 'high' };
  expect(withSavedEffort(observed, saved)).toBe(observed);
  const adapter = { ...matching, provider: 'acp' as const };
  expect(withSavedEffort(adapter, saved)).toBe(adapter);
});

const model = 'gpt-6.3-astra';
const other = 'gpt-6.2-sol';
const work = { id: 'work', name: 'Work', command: 'codex-acp', args: [], icon: 'codex' as const, env: { CODEX_HOME: '/work' } };
const raw = (id = model, efforts = ['low', 'high', 'persistent']): ProviderOptions => ({
  models: [{ id, label: id, isDefault: true, efforts }], model: id, effort: null, modes: [], mode: 'full-access',
});
const claude = { options: async () => raw('claude-opus-5-5', ['high']) };

it('uses live native and named catalogs independently, sharing only the saved permissions and default', async () => {
  const settings = await SettingsFile.load(null);
  await settings.update({ acpAgents: [work], defaults: { codex: { model, effort: 'high' } },
    shownModels: { codex: [other] }, modelPermissions: { codex: [model + '|high'] } });
  const fake = new FakeAppServer();
  fake.models = [{ ...fake.models[0]!, id: model, displayName: model, model, isDefault: true },
    { ...fake.models[1]!, id: other, model: other, isDefault: false }];
  const codex = new CodexEngine({ codexPath: '/cli', env: { CODEX_HOME: '/native' }, spawn(path, args, { env }) {
    expect([path, env.CODEX_HOME]).toEqual(['/cli', '/native']);
    return fake.spawn(path, args);
  } });
  const read = vi.fn(async (path: string, env: Record<string, string>) => {
    expect([path, env.CODEX_HOME]).toEqual(['/cli', '/work']);
    return raw();
  });
  const acp = new AcpEngine({ agents: () => settings.get().acpAgents, env: { CODEX_HOME: '/native' }, records: await AcpRecords.load(null),
    resolve: async () => null, codex: { resolve: async () => '/cli', read } });
  try {
    const policy = modelOptions({ codex, claude, acp }, settings, true);
    const named = () => policy.optionsFor('acp', work.id);
    const [a, b, c] = await Promise.all([named(), named(), policy.optionsFor('codex')]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(a).toEqual({ ...c, mode: '', modes: [] });
    expect(a).toMatchObject({ model, effort: 'high', models: [{ id: model, label: 'Astra 6.3', efforts: ['high'] }] });
    expect(policy.catalog('codex').map(m => m.model)).toEqual([model, other]);
    await expect(policy.resolved('codex', model, 'low', work.id)).rejects.toThrow(/not enabled/);
    const pick = await policy.resolved('codex', null, null);
    await codex.start({ ...pick, provider: 'codex', cwd: '/project', images: [], mode: null, text: 'fixture' });
    expect(fake.requests('thread/start')[0]).toMatchObject({ model });
    expect(fake.requests('turn/start')[0]).toMatchObject({ model, effort: 'high' });

    await settings.update({ modelPermissions: { codex: [other + '|low', model + '|high', model + '|persistent'] } });
    expect((await named()).models[0]?.efforts).toEqual(['high', 'persistent']);
    read.mockResolvedValue(raw(other, ['low']));
    expect(await named()).toMatchObject({ model: other, effort: 'low', models: [{ id: other, label: 'Sol 6.2' }] });
    await expect(policy.resolved('codex', model, 'high', work.id)).rejects.toThrow(/not enabled/);
    expect((await policy.optionsFor('codex')).model).toBe(model);
    fake.models = [];
    await expect(policy.optionsFor('codex')).rejects.toThrow(/not enabled/);
    const choices = await projectChoices('coordinator', { options: (p, agent) => agent ? named() : policy.optionsFor(p),
      workerReason: async () => null, connectionReason: async () => null, saved: [], profile: () => undefined,
      profiles: async () => [{ provider: 'codex', agent: work.id, account: 'Work' }] });
    expect(choices.filter(c => c.agent === work.id)).toMatchObject([{ model: other, effort: 'low' }]);
    read.mockRejectedValue(new Error('offline'));
    await expect(named()).rejects.toThrow('offline');
  } finally { await Promise.all([codex.stop(), acp.stop()]); }
});

it('discards an in-flight read if its login changes and leaves custom ACP launches alone', async () => {
  let agent: AcpAgentConfig = work;
  const read = vi.fn(async () => raw());
  const engine = new AcpEngine({ agents: () => [agent], env: {}, records: await AcpRecords.load(null),
    resolve: async () => null, codex: { resolve: async () => '/cli', read } });
  try {
    const old = engine.options(work.id);
    agent = { ...work, env: { CODEX_HOME: '/different' } };
    await expect(old).rejects.toThrow(/login changed/);
    agent = { ...work, env: { ...work.env, CODEX_PATH: '/other/cli' } };
    expect((await engine.options(work.id)).models).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
  } finally { await engine.stop(); }
});
