import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { allowedProfiles, profileId } from '../shared/modelPolicy.ts';
import { EMPTY_SETTINGS, SettingsFile } from './settingsFile.ts';

let dir: string;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ac-settings-')); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

describe('settings.json', () => {
  it('persists only a valid new-chat preference, including explicit Auto, and removes it on reset', async () => {
    const file = path.join(dir, 'settings.json');
    const settings = await SettingsFile.load(file);
    expect(settings.get()).not.toHaveProperty('newChatSafety');
    for (const newChatSafety of ['strict', 'turbo', 'auto'] as const) {
      await settings.update({ newChatSafety });
      await settings.update({ animateDockIcon: false });
      expect((await SettingsFile.load(file)).get()).toMatchObject({ newChatSafety, animateDockIcon: false });
    }
    await settings.update({ newChatSafety: null });
    const raw = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(raw).not.toHaveProperty('newChatSafety');
    await fs.writeFile(file, JSON.stringify({ ...raw, newChatSafety: 'unrestricted' }));
    const again = (await SettingsFile.load(file)).get();
    expect(again).not.toHaveProperty('newChatSafety');
    expect(again.animateDockIcon).toBe(false);
  });

  it('starts empty, keeps what each patch names, and reads back after a restart', async () => {
    const file = path.join(dir, 'settings.json');
    const s = await SettingsFile.load(file);
    expect(s.get()).toEqual(EMPTY_SETTINGS);
    await s.update({ defaults: { claude: { model: 'opus', effort: 'high' } } });
    await s.update({ shownModels: { codex: ['gpt-6.2-astra'] }, openAtLogin: true });
    const again = await SettingsFile.load(file);
    expect(again.get()).toEqual({
      agentConnection: 'claude-login',
      defaults: { claude: { model: 'opus', effort: 'high' }, codex: { model: null, effort: null } },
      shownModels: { claude: null, codex: ['gpt-6.2-astra'] },
      acpAgents: [],
      limitReset: 'ask',
      animateDockIcon: true,
      cleanAnswers: true,
      composerSuggestions: true,
      communicationRules: { on: true, text: null },
    });
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).not.toHaveProperty('openAtLogin');
  });

  it('keeps "When a limit resets": Ask until Continue automatically is chosen', async () => {
    const file = path.join(dir, 'settings.json');
    const s = await SettingsFile.load(file);
    expect(s.get().limitReset).toBe('ask');
    await s.update({ limitReset: 'continue' });
    expect((await SettingsFile.load(file)).get().limitReset).toBe('continue');
    await s.update({ defaults: { codex: { model: null, effort: null } } });
    expect((await SettingsFile.load(file)).get().limitReset).toBe('continue');
  });

  it('animates the Dock icon until it is turned off, and keeps that', async () => {
    const file = path.join(dir, 'settings.json');
    const s = await SettingsFile.load(file);
    expect(s.get().animateDockIcon).toBe(true);
    await s.update({ animateDockIcon: false });
    expect((await SettingsFile.load(file)).get().animateDockIcon).toBe(false);
    await s.update({ limitReset: 'continue' });
    expect((await SettingsFile.load(file)).get().animateDockIcon).toBe(false);
  });

  it('shows clean answers and sends the default rules until changed, and keeps the change', async () => {
    const file = path.join(dir, 'settings.json');
    const s = await SettingsFile.load(file);
    expect(s.get()).toMatchObject({ cleanAnswers: true, communicationRules: { on: true, text: null } });
    await s.update({ composerSuggestions: false, cleanAnswers: false, communicationRules: { on: false, text: 'Be terse.' } });
    await s.update({ limitReset: 'continue' });
    const again = (await SettingsFile.load(file)).get();
    expect(again).toMatchObject({ composerSuggestions: false, cleanAnswers: false, communicationRules: { on: false, text: 'Be terse.' } });
    await s.update({ communicationRules: { on: true, text: null } });
    expect((await SettingsFile.load(file)).get().communicationRules).toEqual({ on: true, text: null });
  });

  it('opens legacy settings and persists the connection without the submitted key', async () => {
    const file = path.join(dir, 'settings.json');
    const legacy = { version: 1, defaults: EMPTY_SETTINGS.defaults, shownModels: { claude: ['sonnet'], codex: null } };
    await fs.writeFile(file, JSON.stringify(legacy));
    const settings = await SettingsFile.load(file);
    expect(settings.get()).toMatchObject({ agentConnection: 'claude-login', shownModels: legacy.shownModels });
    await settings.update({ agentConnection: 'codex-api', agentKey: { provider: 'codex', key: 'test-secret' } });
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ ...legacy, agentConnection: 'codex-api' });
    expect((await SettingsFile.load(file)).get().agentConnection).toBe('codex-api');
  });

  it('migrates the ticked model pairs to the allowed rows; unticked ones stay out, added ones persist', async () => {
    const file = path.join(dir, 'settings.json');
    // Written by the checkbox list: only the ticked pairs were saved.
    const old = { version: 1, defaults: EMPTY_SETTINGS.defaults, shownModels: EMPTY_SETTINGS.shownModels,
      modelPermissions: { claude: ['claude-opus-5-5|high', 'claude-fable-5-2|high'] } };
    await fs.writeFile(file, JSON.stringify(old));
    const s = await SettingsFile.load(file);
    expect(allowedProfiles('claude', s.get().modelPermissions?.claude).map(profileId)).toEqual(['claude-opus-5-5|high', 'claude-fable-5-2|high']);
    // Never edited: the whole starting set.
    expect(allowedProfiles('codex', s.get().modelPermissions?.codex).map(profileId)).toEqual(['gpt-6.2-astra|high', 'gpt-6.2-sol|high']);
    await s.update({ modelPermissions: { claude: ['claude-opus-5-5|high', 'claude-fable-5-2|high', 'claude-sonnet-5-5|low'] } });
    expect((await SettingsFile.load(file)).get().modelPermissions).toEqual({ claude: ['claude-opus-5-5|high', 'claude-fable-5-2|high', 'claude-sonnet-5-5|low'] });
  });

  it('keeps the ACP agents a patch names; a file with an invalid one is set aside', async () => {
    const file = path.join(dir, 'settings.json');
    const s = await SettingsFile.load(file);
    const gemini = { id: 'gemini', name: 'Gemini CLI', command: 'gemini', args: ['--acp'], env: { GEMINI_API_KEY: 'k' }, icon: 'agent' as const };
    await s.update({ acpAgents: [gemini] });
    await s.update({ defaults: { codex: { model: 'gpt', effort: null } } });
    expect((await SettingsFile.load(file)).get().acpAgents).toEqual([gemini]);
    await s.update({ acpAgents: [] });
    expect((await SettingsFile.load(file)).get().acpAgents).toEqual([]);
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...data, acpAgents: [{ ...gemini, id: 'Bad Id' }] }));
    expect((await SettingsFile.load(file)).get().acpAgents).toEqual([]);
  });

  it('a damaged file is moved aside and the settings start empty', async () => {
    const file = path.join(dir, 'settings.json');
    await fs.writeFile(file, JSON.stringify({ version: 1, defaults: { claude: 3 } }));
    expect((await SettingsFile.load(file)).get()).toEqual(EMPTY_SETTINGS);
    expect((await fs.readdir(dir)).some((f) => f.startsWith('settings.json.bad-'))).toBe(true);
  });

  it('keeps the canvas agent on a named profile until a connection is picked by itself', async () => {
    const file = path.join(dir, 'settings.json');
    const settings = await SettingsFile.load(file);
    await settings.update({ agentConnection: 'claude-login', agentProfile: 'claude-work' });
    expect((await SettingsFile.load(file)).get()).toMatchObject({ agentConnection: 'claude-login', agentProfile: 'claude-work' });
    await settings.update({ limitReset: 'continue' });
    expect(settings.get().agentProfile).toBe('claude-work');
    await settings.update({ agentConnection: 'codex-login' });
    expect(settings.get().agentProfile).toBeUndefined();
    await settings.update({ agentConnection: 'claude-login', agentProfile: 'claude-work' });
    await settings.update({ agentProfile: null });
    expect((await SettingsFile.load(file)).get().agentProfile).toBeUndefined();
  });
});
