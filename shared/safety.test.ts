import { describe, expect, it } from 'vitest';
import {
  capForAgent, DEFAULT_SAFETY, isSafetyLevel, isTurboMode, levelForMode, levelOf, levelOfMode, mayChange, modeAllowed, modeFor, raises,
  resolveStart, SAFETY_LEVELS, safetyTruth, TURBO_EXPLANATION,
} from './safety.ts';

describe('safety levels', () => {
  it('are Strict, Auto and Turbo, and the default is Auto', () => {
    expect(SAFETY_LEVELS).toEqual(['strict', 'auto', 'turbo']);
    expect(DEFAULT_SAFETY).toBe('auto');
    expect(isSafetyLevel('turbo')).toBe(true);
    expect(isSafetyLevel('bypass')).toBe(false);
  });

  it('raising is any step toward Turbo; everything else is lowering', () => {
    expect(raises('strict', 'auto')).toBe(true);
    expect(raises('auto', 'turbo')).toBe(true);
    expect(raises('strict', 'turbo')).toBe(true);
    expect(raises('turbo', 'auto')).toBe(false);
    expect(raises('auto', 'strict')).toBe(false);
    expect(raises('auto', 'auto')).toBe(false);
  });
});

describe('levels and provider modes', () => {
  it('Claude: each level names its modes, its own first', () => {
    expect(modeFor('claude', 'strict', null)).toBe('default');
    expect(modeFor('claude', 'turbo', null)).toBe('bypassPermissions');
    // Auto with no mode named is the provider's default: nothing is forced.
    expect(modeFor('claude', 'auto', null)).toBeNull();
    for (const mode of ['auto', 'default', 'acceptEdits', 'plan']) expect(modeAllowed('claude', 'auto', mode)).toBe(true);
    expect(modeAllowed('claude', 'auto', 'bypassPermissions')).toBe(false);
    expect(modeAllowed('claude', 'strict', 'auto')).toBe(false);
    expect(modeAllowed('claude', 'strict', 'acceptEdits')).toBe(false);
    expect(modeAllowed('claude', 'strict', 'plan')).toBe(true);
    expect(modeAllowed('claude', 'turbo', 'auto')).toBe(false);
  });

  it('a mode that fits the level is kept; one that does not gives way to the level’s own', () => {
    expect(modeFor('claude', 'auto', 'acceptEdits')).toBe('acceptEdits');
    expect(modeFor('claude', 'strict', 'plan')).toBe('plan');
    expect(modeFor('claude', 'strict', 'acceptEdits')).toBe('default');
    expect(modeFor('claude', 'auto', 'bypassPermissions')).toBe('auto');
    expect(modeFor('claude', 'turbo', 'plan')).toBe('bypassPermissions');
    expect(modeFor('codex', 'strict', 'full-access')).toBe('auto');
    expect(modeFor('codex', 'strict', 'read-only')).toBe('read-only');
    expect(modeFor('codex', 'turbo', 'auto')).toBe('full-access');
    expect(modeFor('codex', 'auto', 'full-access')).toBe('auto');
  });

  it('the old modes still stand for a level: Bypass and Full access are Turbo, the rest Auto', () => {
    expect(levelOfMode('claude', 'bypassPermissions')).toBe('turbo');
    for (const mode of ['auto', 'default', 'acceptEdits', 'plan']) expect(levelOfMode('claude', mode)).toBe('auto');
    expect(levelOfMode('codex', 'full-access')).toBe('turbo');
    expect(levelOfMode('codex', 'auto')).toBe('auto');
    expect(levelOfMode('codex', 'read-only')).toBe('auto');
    expect(levelOfMode('claude', null)).toBe('auto');
    expect(isTurboMode('claude', 'bypassPermissions')).toBe(true);
    expect(isTurboMode('codex', 'full-access')).toBe(true);
    expect(isTurboMode('acp', 'yolo')).toBe(false);
  });

  it('Strict is never read from a mode: Ask alone is not Strict', () => {
    expect(levelOfMode('claude', 'default')).toBe('auto');
    expect(levelOf('claude', { mode: 'default' })).toBe('auto');
  });

  it('a session from before levels reads its level from its saved mode; a saved level wins', () => {
    expect(levelOf('claude', { mode: null })).toBe('auto');
    expect(levelOf('claude', { mode: 'acceptEdits' })).toBe('auto');
    expect(levelOf('claude', { mode: 'bypassPermissions' })).toBe('turbo');
    expect(levelOf('claude', { mode: 'bypassPermissions', safety: 'strict' })).toBe('strict');
    expect(levelOf('codex', { mode: 'full-access' })).toBe('turbo');
  });

  it('Codex: the owner’s own config is part of Auto, even when it is Full access', () => {
    expect(modeAllowed('codex', 'auto', 'full-access')).toBe(false);
    expect(modeAllowed('codex', 'auto', 'full-access', 'full-access')).toBe(true);
    expect(levelOfMode('codex', 'full-access', 'full-access')).toBe('auto');
    expect(levelOf('codex', { mode: 'full-access' }, 'full-access')).toBe('auto');
    expect(modeFor('codex', 'auto', 'full-access', 'full-access')).toBe('full-access');
    // It is never part of Strict.
    expect(modeAllowed('codex', 'strict', 'full-access', 'full-access')).toBe(false);
    expect(modeFor('codex', 'strict', 'full-access', 'full-access')).toBe('auto');
  });

  it('picking a mode outside the level moves the level, so the two never contradict', () => {
    expect(levelForMode('claude', 'auto', 'plan')).toBe('auto');
    expect(levelForMode('claude', 'auto', 'bypassPermissions')).toBe('turbo');
    expect(levelForMode('claude', 'turbo', 'acceptEdits')).toBe('auto');
    expect(levelForMode('claude', 'strict', 'default')).toBe('strict');
    expect(levelForMode('claude', 'strict', 'auto')).toBe('auto');
    expect(levelForMode('codex', 'auto', 'full-access')).toBe('turbo');
    expect(levelForMode('codex', 'strict', 'read-only')).toBe('strict');
  });

  it('an ACP agent’s own modes fit every level: Agent canvas cannot rank them', () => {
    expect(modeAllowed('acp', 'strict', 'yolo')).toBe(true);
    expect(modeFor('acp', 'strict', 'yolo')).toBe('yolo');
    expect(levelOfMode('acp', 'yolo')).toBe('auto');
  });
});

describe('who may have what', () => {
  it('the owner starts a session at the level they picked', () => {
    expect(resolveStart({ provider: 'claude', safety: 'turbo', mode: 'auto' }, 'owner')).toEqual({ safety: 'turbo', mode: 'bypassPermissions', capped: null });
    expect(resolveStart({ provider: 'claude', safety: 'strict', mode: 'auto' }, 'owner')).toEqual({ safety: 'strict', mode: 'default', capped: null });
    expect(resolveStart({ provider: 'codex', safety: 'strict', mode: null }, 'owner')).toEqual({ safety: 'strict', mode: 'auto', capped: null });
  });

  it('with no level picked, the owner’s request is read as before levels', () => {
    expect(resolveStart({ provider: 'claude', mode: null }, 'owner')).toEqual({ safety: 'auto', mode: null, capped: null });
    expect(resolveStart({ provider: 'claude', mode: 'acceptEdits' }, 'owner')).toEqual({ safety: 'auto', mode: 'acceptEdits', capped: null });
    expect(resolveStart({ provider: 'claude', mode: 'bypassPermissions' }, 'owner')).toEqual({ safety: 'turbo', mode: 'bypassPermissions', capped: null });
    // The owner's Codex config as written stays Auto.
    expect(resolveStart({ provider: 'codex', safety: 'auto', mode: 'full-access' }, 'owner', 'full-access')).toEqual({ safety: 'auto', mode: 'full-access', capped: null });
  });

  it('an agent gets at most Auto: a Turbo level is taken down and said so', () => {
    expect(capForAgent('turbo')).toBe('auto');
    expect(capForAgent('strict')).toBe('strict');
    expect(capForAgent(undefined)).toBe('auto');
    expect(resolveStart({ provider: 'claude', safety: 'turbo', mode: null }, 'agent')).toEqual({ safety: 'auto', mode: null, capped: 'turbo' });
    expect(resolveStart({ provider: 'codex', safety: 'turbo', mode: null }, 'agent')).toEqual({ safety: 'auto', mode: null, capped: 'turbo' });
    expect(resolveStart({ provider: 'acp', safety: 'turbo', mode: null }, 'agent')).toEqual({ safety: 'auto', mode: null, capped: 'turbo' });
  });

  it('an agent cannot reach Turbo through a mode either', () => {
    expect(resolveStart({ provider: 'claude', mode: 'bypassPermissions' }, 'agent')).toEqual({ safety: 'auto', mode: null, capped: 'turbo' });
    expect(resolveStart({ provider: 'codex', mode: 'full-access' }, 'agent')).toEqual({ safety: 'auto', mode: null, capped: 'turbo' });
    // Not even where Full access is the owner's own Codex config: the agent's ask for it is dropped.
    expect(resolveStart({ provider: 'codex', mode: 'full-access' }, 'agent', 'full-access')).toEqual({ safety: 'auto', mode: null, capped: 'turbo' });
    expect(resolveStart({ provider: 'claude', safety: 'auto', mode: 'bypassPermissions' }, 'agent')).toEqual({ safety: 'auto', mode: null, capped: 'turbo' });
  });

  it('an agent may ask for Strict or Auto, and for an ordinary mode', () => {
    expect(resolveStart({ provider: 'claude', safety: 'strict', mode: null }, 'agent')).toEqual({ safety: 'strict', mode: 'default', capped: null });
    expect(resolveStart({ provider: 'claude', mode: 'plan' }, 'agent')).toEqual({ safety: 'auto', mode: 'plan', capped: null });
    expect(resolveStart({ provider: 'claude', mode: null }, 'agent')).toEqual({ safety: 'auto', mode: null, capped: null });
  });

  it('only the owner raises a level; anyone lowers one', () => {
    expect(mayChange('auto', 'turbo', 'owner')).toBe(true);
    expect(mayChange('strict', 'auto', 'owner')).toBe(true);
    expect(mayChange('auto', 'turbo', 'agent')).toBe(false);
    expect(mayChange('strict', 'auto', 'agent')).toBe(false);
    expect(mayChange('strict', 'turbo', 'agent')).toBe(false);
    expect(mayChange('turbo', 'auto', 'agent')).toBe(true);
    expect(mayChange('auto', 'strict', 'agent')).toBe(true);
    expect(mayChange('turbo', 'strict', 'agent')).toBe(true);
  });
});

describe('the truth per provider', () => {
  const text = (t: { summary: string; points: { text: string }[]; mechanism: string }) => [t.summary, ...t.points.map((p) => p.text), t.mechanism].join('\n');

  it('Claude Strict names its real mechanism, and what the sandbox does not cover', () => {
    const t = safetyTruth('claude', 'strict');
    expect(t.mechanism).toMatch(/default.*sandbox/i);
    expect(t.mechanism).toMatch(/failIfUnavailable/);
    expect(t.points.filter((p) => !p.held).map((p) => p.text).join(' ')).toMatch(/file and web tools are not sandboxed/);
    expect(t.points.filter((p) => !p.held).map((p) => p.text).join(' ')).toMatch(/MCP servers and hooks/);
  });

  it('Codex Strict names the approval policy and the permissions profile', () => {
    expect(safetyTruth('codex', 'strict').mechanism).toMatch(/untrusted.*agent-canvas-strict/);
    expect(safetyTruth('codex', 'strict', { mode: 'read-only' }).mechanism).toMatch(/agent-canvas-strict-read.*:read-only/);
  });

  it('Turbo says plainly that nothing asks and nothing is sandboxed', () => {
    expect(safetyTruth('claude', 'turbo').mechanism).toMatch(/bypassPermissions/);
    expect(safetyTruth('codex', 'turbo').mechanism).toMatch(/never.*danger-full-access/);
    for (const provider of ['claude', 'codex'] as const) expect(safetyTruth(provider, 'turbo').points.some((p) => !p.held && /No sandbox/.test(p.text))).toBe(true);
  });

  it('Codex Auto says so when the owner’s config already gives full access', () => {
    const t = safetyTruth('codex', 'auto', { mode: 'full-access', own: 'full-access' });
    expect(t.summary).toMatch(/your Codex config.*full access/);
    expect(t.points[0]).toMatchObject({ held: false });
    // Without that config, Auto is Codex's workspace sandbox.
    expect(safetyTruth('codex', 'auto', { mode: 'auto', own: 'auto' }).mechanism).toMatch(/workspace-write/);
  });

  it('an ACP agent is told apart: what is not enforced for it is said in those words', () => {
    for (const level of ['strict', 'auto'] as const) {
      expect(text(safetyTruth('acp', level, { agent: 'Gemini' }))).toMatch(/Not enforced for this agent/);
    }
    expect(safetyTruth('acp', 'strict', { agent: 'Gemini' }).mechanism).toMatch(/sandbox-exec/);
    expect(safetyTruth('acp', 'turbo', { agent: 'Gemini' }).summary).toMatch(/approves Gemini’s requests without asking/);
  });

  it('Turbo’s one-time explanation says what it removes and that agents never get it', () => {
    expect(TURBO_EXPLANATION.removes).toHaveLength(3);
    expect(TURBO_EXPLANATION.removes.join(' ')).toMatch(/Approval prompts/);
    expect(TURBO_EXPLANATION.removes.join(' ')).toMatch(/sandbox/);
    expect(TURBO_EXPLANATION.keeps).toMatch(/sessions an agent starts never get Turbo/);
  });
});
