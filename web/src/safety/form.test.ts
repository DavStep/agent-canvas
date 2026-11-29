// The New session form's level and mode: they never contradict each other, Auto is the default
// and leaves the request exactly as it was before levels.
import { describe, expect, it } from 'vitest';
import type { ProviderOptions } from '../../../shared/bridge.ts';
import { chooseMode, chooseSafety, initialForm, startRequest, switchProvider, withOptions, type NewSessionForm } from '../newSession/form.ts';

const models = [{ id: 'default', label: 'Default', isDefault: true }];
const CLAUDE: ProviderOptions = {
  models, model: 'default', effort: null, mode: 'auto',
  modes: [{ id: 'auto', label: 'Auto' }, { id: 'default', label: 'Ask' }, { id: 'acceptEdits', label: 'Accept edits' }, { id: 'plan', label: 'Plan' }, { id: 'bypassPermissions', label: 'Bypass' }],
};
const codex = (mode: string): ProviderOptions => ({
  models, model: 'default', effort: null, mode,
  modes: [{ id: 'read-only', label: 'Read only' }, { id: 'auto', label: 'Auto' }, { id: 'full-access', label: 'Full access' }],
});
const ACP: ProviderOptions = { models: [], model: null, effort: null, mode: 'ask', modes: [{ id: 'ask', label: 'Ask first' }, { id: 'auto', label: 'Auto' }] };

const claude = (): NewSessionForm => ({ ...withOptions(initialForm('claude', '/work/alpha'), 'claude', CLAUDE), text: 'Fix the build' });

describe('New session: the default', () => {
  it('a new form is Auto, and its request carries no level: exactly what was sent before levels', () => {
    const form = claude();
    expect(form).toMatchObject({ safety: 'auto', mode: 'auto' });
    expect(startRequest(form, CLAUDE)).toEqual({ provider: 'claude', cwd: '/work/alpha', model: null, effort: null, mode: 'auto', text: 'Fix the build', images: [] });
  });

  it('a mode of Auto’s picked in the old picker keeps the level at Auto', () => {
    for (const mode of ['default', 'acceptEdits', 'plan']) {
      const form = chooseMode(claude(), CLAUDE, mode);
      expect(form).toMatchObject({ safety: 'auto', mode });
      expect(startRequest(form, CLAUDE)).not.toHaveProperty('safety');
    }
  });
});

describe('New session: a level moves the mode, a mode moves the level', () => {
  it('Claude: Strict is Ask, Turbo is Bypass, back to Auto is Claude’s own default', () => {
    const strict = chooseSafety(claude(), CLAUDE, 'strict');
    expect(strict).toMatchObject({ safety: 'strict', mode: 'default' });
    expect(startRequest(strict, CLAUDE)).toMatchObject({ safety: 'strict', mode: 'default' });
    const turbo = chooseSafety(strict, CLAUDE, 'turbo');
    expect(turbo).toMatchObject({ safety: 'turbo', mode: 'bypassPermissions' });
    expect(startRequest(turbo, CLAUDE)).toMatchObject({ safety: 'turbo', mode: 'bypassPermissions' });
    expect(chooseSafety(turbo, CLAUDE, 'auto')).toMatchObject({ safety: 'auto', mode: 'auto' });
    expect(chooseSafety(strict, CLAUDE, 'auto')).toMatchObject({ safety: 'auto', mode: 'auto' });
  });

  it('Claude: Strict keeps Plan; Bypass picked as a mode is Turbo; a freer mode leaves Strict', () => {
    const plan = chooseSafety(chooseMode(claude(), CLAUDE, 'plan'), CLAUDE, 'strict');
    expect(plan).toMatchObject({ safety: 'strict', mode: 'plan' });
    expect(chooseMode(claude(), CLAUDE, 'bypassPermissions')).toMatchObject({ safety: 'turbo', mode: 'bypassPermissions' });
    expect(chooseMode(plan, CLAUDE, 'acceptEdits')).toMatchObject({ safety: 'auto', mode: 'acceptEdits' });
    expect(chooseMode(chooseSafety(claude(), CLAUDE, 'turbo'), CLAUDE, 'default')).toMatchObject({ safety: 'auto', mode: 'default' });
  });

  it('Codex: Strict keeps Read only, Turbo is Full access, Full access as a mode is Turbo', () => {
    const base: NewSessionForm = { ...switchProvider(claude(), 'codex', codex('auto')) };
    expect(base).toMatchObject({ provider: 'codex', safety: 'auto', mode: 'auto' });
    expect(chooseSafety(chooseMode(base, codex('auto'), 'read-only'), codex('auto'), 'strict')).toMatchObject({ safety: 'strict', mode: 'read-only' });
    expect(chooseSafety(base, codex('auto'), 'turbo')).toMatchObject({ safety: 'turbo', mode: 'full-access' });
    expect(chooseMode(base, codex('auto'), 'full-access')).toMatchObject({ safety: 'turbo', mode: 'full-access' });
  });

  it('Codex with a full-access config: Auto is that config (no level sent), Strict binds over it, and back to Auto is the config again', () => {
    const own = codex('full-access');
    const base = switchProvider(claude(), 'codex', own);
    expect(base).toMatchObject({ safety: 'auto', mode: 'full-access' });
    expect(startRequest(base, own)).not.toHaveProperty('safety');
    // Picking the config's own mode again is not Turbo.
    expect(chooseMode(base, own, 'full-access')).toMatchObject({ safety: 'auto', mode: 'full-access' });
    const strict = chooseSafety(base, own, 'strict');
    expect(strict).toMatchObject({ safety: 'strict', mode: 'auto' });
    expect(chooseSafety(strict, own, 'auto')).toMatchObject({ safety: 'auto', mode: 'full-access' });
  });

  it('an ACP agent keeps its own mode at every level: the level is Agent canvas’s to enforce', () => {
    const base = switchProvider(claude(), 'acp:gemini', ACP);
    for (const level of ['strict', 'turbo', 'auto'] as const) {
      expect(chooseSafety(base, ACP, level)).toMatchObject({ provider: 'acp', agent: 'gemini', safety: level, mode: 'ask' });
    }
    expect(chooseMode(chooseSafety(base, ACP, 'strict'), ACP, 'auto')).toMatchObject({ safety: 'strict', mode: 'auto' });
    expect(startRequest({ ...chooseSafety(base, ACP, 'strict'), text: 'Go' }, ACP)).toMatchObject({ provider: 'acp', agent: 'gemini', safety: 'strict' });
  });

  it('the level stays when the provider changes, with that provider’s mode for it', () => {
    const strict = chooseSafety(claude(), CLAUDE, 'strict');
    expect(switchProvider(strict, 'codex', codex('full-access'))).toMatchObject({ provider: 'codex', safety: 'strict', mode: 'auto' });
    const turbo = chooseSafety(claude(), CLAUDE, 'turbo');
    expect(switchProvider(turbo, 'codex', codex('auto'))).toMatchObject({ safety: 'turbo', mode: 'full-access' });
    // Options still on their way: the mode is filled for the level once they arrive.
    const waiting = switchProvider(strict, 'codex', null);
    expect(waiting).toMatchObject({ safety: 'strict', mode: null });
    expect(withOptions(waiting, 'codex', codex('full-access'))).toMatchObject({ safety: 'strict', mode: 'auto' });
  });
});
