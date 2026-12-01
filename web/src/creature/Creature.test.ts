import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Creature, ProviderDot, type CreatureProps } from './Creature.tsx';

const render = (props: Partial<CreatureProps>) =>
  renderToStaticMarkup(createElement(Creature, { provider: 'claude', state: 'working', size: 40, ...props }));

describe('Creature', () => {
  it('uses the established full-colour still artwork for each backend Dot', () => {
    for (const [provider, art] of [['claude', 'claude-dot.png'], ['codex', 'sebastian-violet.png']] as const) {
      const mark = renderToStaticMarkup(createElement(ProviderDot, { provider }));
      expect(mark).toContain(art);
      expect(mark).toContain('aria-hidden="true"');
    }
  });

  it('uses each provider’s portrait and motion assets at every size', () => {
    for (const [provider, portrait] of [['codex', 'sebastian-violet'], ['claude', 'claude-dot']] as const) {
      for (const size of [20, 40, 72] as const) {
        const working = render({ provider, size, state: 'working' });
        expect(working).toContain(`${portrait}-typing.png`);
        expect(working).toContain('class="cr-gaze"');
        expect(render({ provider, size, state: 'done' })).toContain(`${portrait}.png`);
      }
      for (const state of ['idle', 'unknown'] as const) {
        expect(render({ provider, state })).toContain('is-quiet');
      }
    }
  });

  it('uses the ringless canvas globe for the project orchestrator at every size', () => {
    for (const size of [20, 24, 40, 72] as const) {
      const globe = render({ provider: 'orchestrator', size });
      expect(globe).toContain('aria-label="Project orchestrator"');
      expect(globe).toContain('data-globe="idle"');
      expect(globe).not.toContain('data-ring="on"');
    }
  });

  it('names its provider for screen readers', () => {
    expect(render({ provider: 'claude' })).toContain('aria-label="Claude Code"');
    expect(render({ provider: 'codex' })).toContain('aria-label="Codex"');
  });

  it('adds an amber attention dot only while waiting', () => {
    expect(render({ state: 'needs_you' })).toContain('class="cr-attention"');
    for (const state of ['working', 'idle', 'unknown', 'done'] as const) {
      expect(render({ state })).not.toContain('class="cr-attention"');
    }
  });

  // The gaze strip is 13 poses side by side. A steps() transition on the strip's transform split the
  // portrait in half when the pointer left mid-turn: the reverse transition divides the shorter
  // distance into the same number of steps, so it stops between poses. An integer pose cannot.
  it('moves the gaze strip by whole poses only', () => {
    const css = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css('theme.css')).toMatch(/@property --gaze-frame\s*\{[^}]*syntax:\s*'<integer>'/);
    const strip = css('motion.css').match(/\.cr \.cr-gaze::before\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(strip).toContain('var(--gaze-frame)');
    expect(strip).toMatch(/transition:\s*--gaze-frame\b/);
    expect(strip).not.toMatch(/transition:[^;]*\btransform\b/);
  });
});
