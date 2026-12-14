import { describe, expect, it } from 'vitest';
import type { NewSessionRequest } from '../../shared/bridge.ts';
import type { SessionProvider } from '../../shared/chat.ts';
import { modeFor, type SafetyLevel } from '../../shared/safety.ts';
import { actorOfRun, SafetyDesk, SafetyRefused, type SavedSafety } from './desk.ts';

interface Card { provider: SessionProvider; saved: SavedSafety; coordinator?: boolean }

/** A desk over a few made-up cards, recording what reaches the engines and the saved settings. */
function setup(cards: Record<string, Card>, own: Partial<Record<SessionProvider, string | null>> = {}) {
  const applied: { id: string; level: SafetyLevel }[] = [];
  let changes = 0;
  const desk = new SafetyDesk({
    provider: (id) => cards[id]?.provider ?? null,
    coordinator: (id) => cards[id]?.coordinator === true,
    saved: (id) => cards[id]!.saved,
    save: async (id, patch) => { cards[id]!.saved = { ...cards[id]!.saved, ...patch }; },
    own: async (provider) => own[provider] ?? null,
    apply: async (id, level) => {
      applied.push({ id, level });
      return { safety: level, mode: modeFor(cards[id]!.provider, level, cards[id]!.saved.mode) };
    },
    changed: () => { changes++; },
  });
  return { desk, applied, cards, changes: () => changes };
}

it('interprets legacy Codex modes against the configuration of that card', async () => {
  const desk = new SafetyDesk({
    provider: () => 'codex', coordinator: () => false, saved: () => ({ mode: 'full-access' }),
    own: async (_, id) => id === 'inherited' ? 'full-access' : 'auto',
    save: async () => {}, apply: async () => ({ mode: 'auto' }),
  });
  expect(await desk.level('inherited')).toBe('auto');
  expect(await desk.level('explicit')).toBe('turbo');
});

it('applies and saves Auto even if a full-access configuration was previously called Auto', async () => {
  const { desk, applied, cards } = setup({ card: { provider: 'codex', saved: { safety: 'auto', mode: 'full-access' } } }, { codex: 'full-access' });
  expect(await desk.restorable('card', 'full-access')).toBe(false);
  await desk.change('card', 'auto', 'owner');
  expect(applied).toEqual([{ id: 'card', level: 'auto' }]);
  expect(cards.card!.saved).toEqual({ safety: 'auto', mode: 'auto' });
});

it('changing Canvas safety preserves inherited ACP mode even when the adapter currently reports Auto', async () => {
  const saved: SavedSafety = { mode: null };
  const desk = new SafetyDesk({
    provider: () => 'acp', coordinator: () => false, own: async () => null,
    saved: () => saved, save: async (_, patch) => { Object.assign(saved, patch); },
    apply: async (_, safety) => ({ safety, mode: 'auto' }),
  });
  await desk.change('worker', 'strict', 'owner');
  expect(saved).toEqual({ mode: null, safety: 'strict' });
});

const req = (over: Partial<NewSessionRequest> = {}): NewSessionRequest =>
  ({ provider: 'claude', cwd: '/work/demo', model: null, effort: null, mode: null, text: 'Do the thing', images: [], ...over });

describe('SafetyDesk: starting a session', () => {
  it('a new session with nothing picked starts in Auto, for the owner and for an agent alike', async () => {
    const { desk } = setup({});
    expect((await desk.start(req(), 'owner')).req).toMatchObject({ safety: 'auto', mode: null });
    expect((await desk.start(req(), 'agent')).req).toMatchObject({ safety: 'auto', mode: null });
  });

  it('the owner gets Turbo when they picked it', async () => {
    const { desk } = setup({});
    expect(await desk.start(req({ safety: 'turbo' }), 'owner')).toMatchObject({ req: { safety: 'turbo', mode: 'bypassPermissions' }, capped: null });
    expect(await desk.start(req({ provider: 'codex', safety: 'turbo' }), 'owner')).toMatchObject({ req: { safety: 'turbo', mode: 'full-access' }, capped: null });
  });

  it('a session an agent starts never gets Turbo: asked as a level, it starts in Auto', async () => {
    const { desk } = setup({});
    for (const provider of ['claude', 'codex', 'acp'] as const) {
      const answer = await desk.start(req({ provider, safety: 'turbo', ...(provider === 'acp' ? { agent: 'gemini' } : {}) }), 'agent');
      expect(answer.req.safety).toBe('auto');
      expect(answer.capped).toBe('turbo');
    }
  });

  it('nor asked as a mode: Bypass and Full access from an agent become the provider’s default', async () => {
    const { desk } = setup({});
    expect(await desk.start(req({ mode: 'bypassPermissions' }), 'agent')).toMatchObject({ req: { safety: 'auto', mode: null }, capped: 'turbo' });
    expect(await desk.start(req({ provider: 'codex', mode: 'full-access' }), 'agent')).toMatchObject({ req: { safety: 'auto', mode: null }, capped: 'turbo' });
  });

  it('Turbo is not inherited: an agent’s request carries no level from the session that made it', async () => {
    // The orchestrator itself runs prompt-free; what it starts is asked for on its own terms.
    const { desk } = setup({ orchestrator: { provider: 'claude', saved: { mode: 'bypassPermissions' }, coordinator: true } });
    expect((await desk.start(req(), 'agent')).req).toMatchObject({ safety: 'auto', mode: null });
  });

  it('an agent may start a session in Strict', async () => {
    const { desk } = setup({});
    expect(await desk.start(req({ safety: 'strict' }), 'agent')).toMatchObject({ req: { safety: 'strict', mode: 'default' }, capped: null });
  });

  it('the owner’s Auto request overrides full-access config; an agent’s explicit ask for it is still dropped', async () => {
    const { desk } = setup({}, { codex: 'full-access' });
    expect((await desk.start(req({ provider: 'codex', safety: 'auto', mode: 'full-access' }), 'owner')).req).toMatchObject({ safety: 'auto', mode: 'auto' });
    expect(await desk.start(req({ provider: 'codex', mode: 'full-access' }), 'agent')).toMatchObject({ req: { safety: 'auto', mode: null }, capped: 'turbo' });
  });
});

describe('queued and scheduled runs', () => {
  it('only a run the owner queued themselves starts as the owner; an agent’s, an orchestrator’s or a schedule’s is an agent', async () => {
    expect(actorOfRun('owner')).toBe('owner');
    for (const by of ['agent', 'orchestrator', 'schedule', 'routine', 'workflow', '']) expect(actorOfRun(by)).toBe('agent');
    // So a scheduled run that asks for Turbo starts its session in Auto.
    const { desk } = setup({});
    expect(await desk.start(req({ safety: 'turbo' }), actorOfRun('orchestrator'))).toMatchObject({ req: { safety: 'auto', mode: null }, capped: 'turbo' });
    expect(await desk.start(req({ provider: 'codex', mode: 'full-access' }), actorOfRun('agent'))).toMatchObject({ req: { safety: 'auto', mode: null }, capped: 'turbo' });
  });
});

describe('SafetyDesk: changing a level', () => {
  it('the owner raises a session to Turbo with their click', async () => {
    const { desk, applied, cards, changes } = setup({ s: { provider: 'claude', saved: { mode: 'auto' } } });
    expect(await desk.change('s', 'turbo', 'owner')).toBe('turbo');
    expect(applied).toEqual([{ id: 's', level: 'turbo' }]);
    expect(cards.s!.saved).toEqual({ mode: 'bypassPermissions', safety: 'turbo' });
    expect(changes()).toBe(1);
  });

  it('no agent raises a level: to Turbo, or from Strict back to Auto', async () => {
    const { desk, applied, cards } = setup({
      auto: { provider: 'claude', saved: { mode: 'auto' } },
      strict: { provider: 'codex', saved: { mode: 'auto', safety: 'strict' } },
    });
    await expect(desk.change('auto', 'turbo', 'agent')).rejects.toBeInstanceOf(SafetyRefused);
    await expect(desk.change('auto', 'turbo', 'agent')).rejects.toThrow(/Only the owner can raise a session’s safety level.*stays at Auto; Turbo was not applied/);
    await expect(desk.change('strict', 'auto', 'agent')).rejects.toThrow(/stays at Strict; Auto was not applied/);
    await expect(desk.change('strict', 'turbo', 'agent')).rejects.toBeInstanceOf(SafetyRefused);
    expect(applied).toEqual([]);
    expect(cards.auto!.saved).toEqual({ mode: 'auto' });
    expect(cards.strict!.saved).toEqual({ mode: 'auto', safety: 'strict' });
  });

  it('an agent lowers a level, always', async () => {
    const { desk, applied, cards } = setup({
      turbo: { provider: 'claude', saved: { mode: 'bypassPermissions', safety: 'turbo' } },
      auto: { provider: 'claude', saved: { mode: 'acceptEdits' } },
    });
    expect(await desk.change('turbo', 'auto', 'agent')).toBe('auto');
    expect(await desk.change('auto', 'strict', 'agent')).toBe('strict');
    expect(applied).toEqual([{ id: 'turbo', level: 'auto' }, { id: 'auto', level: 'strict' }]);
    expect(cards.turbo!.saved).toEqual({ mode: 'auto', safety: 'auto' });
    expect(cards.auto!.saved).toEqual({ mode: 'default', safety: 'strict' });
  });

  it('a session from before levels whose mode is Bypass counts as Turbo: an agent cannot put it back after lowering', async () => {
    const { desk } = setup({ old: { provider: 'claude', saved: { mode: 'bypassPermissions' } } });
    expect(await desk.level('old')).toBe('turbo');
    await desk.change('old', 'auto', 'agent');
    await expect(desk.change('old', 'turbo', 'agent')).rejects.toBeInstanceOf(SafetyRefused);
  });

  it('an existing session that never touched the control is at Auto, and stays there', async () => {
    const { desk, applied } = setup({
      plain: { provider: 'claude', saved: { mode: null } },
      edits: { provider: 'claude', saved: { mode: 'acceptEdits' } },
      codex: { provider: 'codex', saved: { mode: 'full-access' } },
    }, { codex: 'full-access' });
    expect(await desk.level('plain')).toBe('auto');
    expect(await desk.level('edits')).toBe('auto');
    // Full access that is just the owner's Codex config is Auto, not a Turbo nobody picked.
    expect(await desk.level('codex')).toBe('auto');
    expect(applied).toEqual([]);
  });

  it('the app’s own coordinators have no level to set', async () => {
    const { desk, applied } = setup({ agent: { provider: 'claude', saved: { mode: 'bypassPermissions' }, coordinator: true } });
    await expect(desk.change('agent', 'strict', 'owner')).rejects.toThrow(/has no safety level to set/);
    expect(applied).toEqual([]);
  });

  it('an unknown session is refused', async () => {
    const { desk } = setup({});
    await expect(desk.change('nope', 'strict', 'agent')).rejects.toThrow(/No session has the id nope/);
  });
});

describe('SafetyDesk: restoring a saved mode', () => {
  it('a chat from before levels gets its saved mode back, whatever it is', async () => {
    const { desk } = setup({ old: { provider: 'claude', saved: { mode: 'bypassPermissions' } } });
    expect(await desk.restorable('old', 'bypassPermissions')).toBe(true);
  });

  it('a mode that does not fit a level picked later is not put back', async () => {
    const { desk } = setup({
      strict: { provider: 'claude', saved: { mode: 'bypassPermissions', safety: 'strict' } },
      auto: { provider: 'codex', saved: { mode: 'full-access', safety: 'auto' } },
    });
    expect(await desk.restorable('strict', 'bypassPermissions')).toBe(false);
    expect(await desk.restorable('strict', 'default')).toBe(true);
    expect(await desk.restorable('auto', 'full-access')).toBe(false);
    expect(await desk.restorable('auto', 'read-only')).toBe(true);
  });
});
