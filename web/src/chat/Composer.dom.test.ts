// @vitest-environment jsdom
import { INITIAL_CATALOG, knownProfiles, restrictOptions } from '../../../shared/modelPolicy.ts';
import { chooseModel, initialForm } from '../newSession/form.ts';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { chooseOption, dropdownOptions } from '../components/dropdownTestUtils.ts';
import { newSessionBridge, profileBridge } from '../bridge.ts';
import { readSettings } from '../settings.ts';
import { EMPTY_SETTINGS } from '../../../server/settingsFile.ts';
import { Composer, type ComposerProps } from './Composer.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it('accepts, dismisses and types over a hint, then clears before confirmation and restores a rejected send', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  let reject!: (reason: Error) => void;
  const send = vi.fn<ComposerProps['onSend']>().mockImplementationOnce(() => new Promise((_, no) => { reject = no; })).mockResolvedValue(undefined);
  const props: ComposerProps = { draftId: 'dom', suggestion: 'Run the tests', provider: 'codex', autoFocus: true, blocked: null,
    running: false, models: [], model: null, modes: [], mode: '', onSend: send, onStop: vi.fn(), onMode: vi.fn(), onModel: vi.fn() };
  const draw = async (p: ComposerProps) => { await act(async () => root.render(createElement(Composer, p))); };
  try {
    await draw(props);
    const field = host.querySelector('textarea')!;
    const key = (key: string, init?: KeyboardEventInit) => act(() => { field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })); });
    expect(field.placeholder).toBe('Run the tests');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'My own question');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(field.value).toBe('My own question');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, '');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    key('Enter'); key('Tab', { shiftKey: true }); key('ArrowRight', { isComposing: true });
    expect(field.value).toBe('');
    key('Escape');
    expect(field.placeholder).toBe('Message Codex…');
    expect(document.activeElement).toBe(field);
    await draw({ ...props, suggestion: 'Check formatting' });
    key('ArrowRight');
    expect(field.value).toBe('Check formatting');
    expect(send).not.toHaveBeenCalled();
    key('Enter'); key('Enter');
    expect(send).toHaveBeenCalledTimes(1);
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    await act(async () => reject(new Error('Offline')));
    expect(field.value).toBe('Check formatting');
    const retry = host.querySelector<HTMLButtonElement>('[role="alert"] button')!;
    expect(retry.textContent).toBe('Retry');
    await act(async () => { retry.click(); retry.click(); });
    expect(send.mock.calls).toEqual([['Check formatting', []], ['Check formatting', []]]);
    expect(field.value).toBe('');
    key('Tab');
    expect(field.value).toBe('Check formatting');
    const settings = vi.spyOn(profileBridge, 'getSettings').mockResolvedValue({
      ...EMPTY_SETTINGS, agentKeys: { claude: false, codex: false }, acpAgents: [], acpPresets: [], openAtLogin: false, composerSuggestions: false,
    });
    await act(async () => { await readSettings(true); });
    await draw({ ...props, running: true, waiting: true, fill: { text: 'Another message' } });
    expect(host.querySelector('[data-testid="composer-status"]')?.textContent).toBe('Waiting for you');
    expect(host.querySelector('button[aria-label="Stop"]')).not.toBeNull();
    key('Enter');
    await act(async () => {});
    expect(send).toHaveBeenLastCalledWith('Another message', [], undefined, 'queue');
    expect(field.placeholder).toBe('Message Codex…');
    key('Tab');
    expect(field.value).toBe('');
    settings.mockRestore();
  } finally { act(() => root.unmount()); host.remove(); }
});

it('takes a model and thinking pick while a turn runs, and says when it waits for the next turn', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const settings = vi.spyOn(profileBridge, 'getSettings').mockResolvedValue({
    ...EMPTY_SETTINGS, agentKeys: { claude: false, codex: false }, acpPresets: [], openAtLogin: false, composerSuggestions: false,
    modelCatalog: INITIAL_CATALOG,
    acpAgents: [{ id: 'claude-acp', name: 'Claude Code (ACP)', command: 'claude-agent-acp', args: [], env: {}, icon: 'claude', path: null, install: '' }],
  });
  const scoped = vi.spyOn(newSessionBridge, 'options').mockResolvedValue(
    restrictOptions('claude', { models: [], modes: [], mode: '', model: null, effort: null }, knownProfiles('claude')));
  const onModel = vi.fn<ComposerProps['onModel']>().mockResolvedValue(undefined);
  const props: ComposerProps = { draftId: 'model-mid-turn', suggestion: null, autoFocus: false, provider: 'claude', blocked: null, running: true,
    models: [], model: 'claude-opus-5-5', effort: 'medium', modes: [], mode: '', onSend: vi.fn(), onStop: vi.fn(), onMode: vi.fn(), onModel };
  const draw = async (p: ComposerProps) => { await act(async () => root.render(createElement(Composer, p))); };
  const chip = (name: string) => host.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="${name}"]`)!;
  const note = (name: string) => chip(name).getAttribute('aria-description');
  // Opens a chip's menu (jsdom has no popover) and picks an option.
  const open = async (name: string) => {
    const menu = document.getElementById(chip(name).getAttribute('popovertarget')!)!;
    await act(async () => { menu.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' })); });
    return menu;
  };
  const pick = async (name: string, value: string) => {
    const menu = await open(name);
    await act(async () => { menu.querySelector<HTMLButtonElement>(`[role="option"][value="${value}"]`)!.click(); });
  };
  const options = async (name: string) => {
    const menu = await open(name);
    const labels = [...menu.querySelectorAll('[role="option"]')].map(o => o.textContent);
    await act(async () => { menu.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'closed' })); });
    return labels;
  };
  try {
    await act(async () => { await readSettings(true); });
    await draw(props);
    // The same chips as New session: the model, then its thinking levels.
    expect(chip('Model').textContent).toContain('Opus 5.5');
    expect(chip('Thinking').textContent).toContain('Medium');
    expect(await options('Model')).toEqual(['Opus 5.5', 'Fable 5.2']);
    expect(await options('Thinking')).toEqual(['High', 'Medium']);
    expect(chip('Thinking').disabled).toBe(false);
    expect(note('Thinking')).toBeNull();
    await pick('Thinking', 'high');
    expect(onModel).toHaveBeenCalledWith('claude-opus-5-5|high');
    // A reopened panel receives the accepted change from chat state.
    await act(async () => root.render(null));
    const turnProfile = { model: props.model, effort: props.effort ?? null };
    await draw({ ...props, effort: 'high', turnProfile });
    expect(chip('Thinking').textContent).toBe('High');
    expect(note('Thinking')).toBe('Thinking changes from Medium to High next turn.');
    expect((await open('Thinking')).querySelector('.dropdown-empty')?.textContent).toBe(note('Thinking'));
    expect(note('Model')).toBeNull();
    await draw({ ...props, model: 'claude-fable-5-2', effort: 'high', turnProfile });
    expect(chip('Model').textContent).toBe('Fable 5.2');
    expect(note('Model')).toBe('Model changes from Opus 5.5 to Fable 5.2 next turn.');
    expect(chip('Model').title).toBe(note('Model'));
    expect(host.querySelectorAll('.picker.is-next-turn')).toHaveLength(2);
    await draw({ ...props, effort: 'high', running: false });
    expect(note('Thinking')).toBeNull();
    // Another model keeps the thinking level it allows.
    await pick('Model', 'claude-fable-5-2');
    expect(onModel).toHaveBeenLastCalledWith('claude-fable-5-2|high');
    // Claude Code's ACP adapter applies the pick at once.
    await draw({ ...props, provider: 'acp', acpAgent: 'claude-acp', running: true });
    expect(scoped).toHaveBeenLastCalledWith('acp', 'claude-acp');
    await pick('Thinking', 'high');
    expect(onModel).toHaveBeenCalledTimes(3);
    expect(note('Thinking')).toBeNull();
    // No saved default, and Low is unavailable on Fable. Compare with the launch form.
    const sonnet = { model: 'claude-sonnet-5-5', label: 'Sonnet 5.5', effort: 'low' };
    const profiles = [...knownProfiles('claude'), sonnet];
    const launch = restrictOptions('claude', { models: [], modes: [], mode: '', model: null, effort: null }, profiles);
    const form = chooseModel({ ...initialForm('claude', null), ...sonnet }, launch, 'claude-fable-5-2');
    expect(form.effort).toBe('high');
    await draw({ ...props, ...sonnet, profiles, running: false });
    await pick('Model', 'claude-fable-5-2');
    expect(onModel).toHaveBeenLastCalledWith(form.model + '|' + form.effort);
    // An orchestrator's chat shows its model and thinking, and they cannot change here.
    await draw({ ...props, fixedModel: { model: 'claude-fable-5-2', effort: 'high' } });
    expect(chip('Model').textContent).toContain('Fable 5.2');
    expect(chip('Thinking').textContent).toContain('High');
    expect(chip('Model').disabled && chip('Thinking').disabled).toBe(true);
  } finally { scoped.mockRestore(); settings.mockRestore(); act(() => root.unmount()); host.remove(); }
});

it('keeps the draft while a model change is pending and only marks accepted picks for the next turn', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  let refuse!: (error: Error) => void;
  const change = new Promise<void>((_, reject) => { refuse = reject; });
  const send = vi.fn().mockResolvedValue(undefined);
  const props: ComposerProps = { draftId: 'pending-model', provider: 'claude', autoFocus: false, blocked: null,
    suggestion: null, running: true, profiles: knownProfiles('claude'), models: [], model: 'claude-opus-5-5',
    effort: 'medium', modes: [], mode: '', onSend: send, onStop: vi.fn(), onMode: vi.fn(), onModel: () => change };
  try {
    await act(async () => root.render(createElement(Composer, props)));
    const field = host.querySelector('textarea')!;
    const enter = () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Keep this');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const chip = host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Thinking"]')!;
    await chooseOption(chip, 'high');
    expect(chip.disabled).toBe(true);
    await act(async () => { enter(); });
    expect(send).not.toHaveBeenCalled();
    expect(field.value).toBe('Keep this');
    await act(async () => refuse(new Error('Unavailable')));
    expect(chip.disabled).toBe(false);
    expect(host.textContent).toContain('Unavailable');
    expect(host.querySelector('.picker.is-next-turn')).toBeNull();
    await act(async () => { enter(); });
    expect(send).toHaveBeenCalledTimes(1);
  } finally { act(() => root.unmount()); host.remove(); }
});

it('uses only the selected Codex login in chat, including after a Settings refresh', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const settings = vi.spyOn(profileBridge, 'getSettings').mockImplementation(async () => ({
    ...EMPTY_SETTINGS, agentKeys: { claude: false, codex: false }, acpPresets: [], openAtLogin: false, modelCatalog: INITIAL_CATALOG,
    acpAgents: [{ id: 'work', name: 'Work', command: 'codex-acp', args: [], env: { CODEX_HOME: '/work' }, icon: 'codex', path: '/bin/codex-acp', install: null }],
  }));
  const model = 'gpt-6.3-astra';
  const scoped = { model, effort: 'high', models: [{ id: model, label: model, isDefault: false, efforts: ['high', 'persistent'] }], modes: [], mode: '' };
  let late!: (o: typeof scoped) => void;
  const options = vi.spyOn(newSessionBridge, 'options').mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
    .mockResolvedValueOnce(scoped).mockResolvedValueOnce({ ...scoped, models: [{ ...scoped.models[0]!, efforts: ['high'] }] });
  const onModel = vi.fn().mockResolvedValue(undefined);
  const props: ComposerProps = { draftId: 'codex', provider: 'codex', autoFocus: false, blocked: null, suggestion: null,
    running: false, models: [], model, effort: 'high', modes: [], mode: '', onSend: vi.fn(), onStop: vi.fn(), onMode: vi.fn(), onModel };
  const chip = (label: string) => host.querySelector(`[role="combobox"][aria-label="${label}"]`)!;
  try {
    await act(async () => { await readSettings(true); });
    await act(async () => root.render(createElement(Composer, props)));
    await act(async () => root.render(createElement(Composer, { ...props, draftId: 'work', provider: 'acp', acpAgent: 'work' })));
    await act(async () => late({ ...scoped, models: [] }));
    expect(options).toHaveBeenLastCalledWith('acp', 'work');
    expect(dropdownOptions(chip('Model')).map(o => o.textContent)).toEqual(['Astra 6.3']);
    expect(dropdownOptions(chip('Thinking')).map(o => o.textContent)).toEqual(['High', 'Persistent']);
    await chooseOption(chip('Thinking'), 'persistent');
    expect(onModel).toHaveBeenCalledWith(model + '|persistent');
    await act(async () => { await readSettings(true, true); });
    expect(dropdownOptions(chip('Thinking')).map(o => o.textContent)).toEqual(['High']);
  } finally { options.mockRestore(); settings.mockRestore(); act(() => root.unmount()); host.remove(); }
});

it.each(['claude', 'codex', 'team', 'el'] as const)('keeps %s chat on confirmed permissions through pending, failed and successful picks', async id => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const settings = vi.spyOn(profileBridge, 'getSettings').mockResolvedValue({
    ...EMPTY_SETTINGS, agentKeys: { claude: false, codex: false }, acpPresets: [], openAtLogin: false,
    acpAgents: [
      { id: 'team', name: 'Claude Example', command: 'claude-agent-acp', args: [], env: {}, icon: 'claude', path: null, install: '' },
      { id: 'el', name: 'El Codex', command: 'codex-acp', args: [], env: { CODEX_HOME: '/fixture' }, icon: 'codex', path: null, install: '' },
    ],
  });
  const claude = id === 'claude' || id === 'team';
  const provider = id === 'team' || id === 'el' ? 'acp' : id;
  const strict = claude ? 'default' : id === 'el' ? 'read-only' : 'auto';
  const full = claude ? 'bypassPermissions' : id === 'el' ? 'agent-full-access' : 'full-access';
  const auto = id === 'el' ? 'workspace-write' : 'auto';
  const onSafety = vi.fn<NonNullable<ComposerProps['onSafety']>>();
  const props: ComposerProps = { provider, draftId: id, acpAgent: id, suggestion: null, autoFocus: false, blocked: null,
    running: false, models: [], profiles: null, model: null, modes: [strict, full, auto].map(id => ({ id, label: id })),
    mode: strict, safety: 'strict', onSend: vi.fn(), onStop: vi.fn(), onMode: vi.fn(), onModel: vi.fn(), onSafety };
  const chip = () => host.querySelector<HTMLButtonElement>('[aria-label="Permissions"]')!;
  const draw = (safety: ComposerProps['safety'], mode: string) => root.render(createElement(Composer, { ...props, safety, mode }));
  try {
    await act(async () => { await readSettings(true); draw('strict', strict); });
    expect(host.querySelector('[aria-label="Agent mode"]')).toBeNull();
    expect(dropdownOptions(chip()).map(o => o.textContent)).toEqual(['Strict', 'Auto', 'Full access']);
    let reject!: (reason: Error) => void;
    onSafety.mockReturnValueOnce(new Promise<void>((_, fail) => { reject = fail; })).mockImplementation(async level => draw(level, auto));
    await chooseOption(chip(), 'auto');
    expect(chip().value).toBe('strict');
    expect(chip().disabled).toBe(true);
    await act(async () => reject(new Error('Mode refused')));
    expect(chip().value).toBe('strict');
    expect(chip().disabled).toBe(false);
    expect(host.textContent).toContain('Mode refused');
    await chooseOption(chip(), 'auto');
    expect(chip().value).toBe('auto');
    await act(async () => draw('turbo', full));
    expect(chip().textContent).toContain('Full access');
    await chooseOption(chip(), 'auto');
    expect(chip().textContent).toContain('Auto');
    expect(onSafety.mock.calls).toEqual([['auto'], ['auto'], ['auto']]);
    expect(props.onMode).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    settings.mockRestore();
  }
});
