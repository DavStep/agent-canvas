import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Creature, type CreatureProps } from './Creature.tsx';

const render = (props: Partial<CreatureProps>) =>
  renderToStaticMarkup(createElement(Creature, { provider: 'claude', state: 'working', size: 40, ...props }));

describe('Creature', () => {
  it('draws distinct round-dot marks with a simplified drawing at small sizes', () => {
    const paths = (provider: CreatureProps['provider'], size: CreatureProps['size']) =>
      [...render({ provider, size }).matchAll(/ d="([^"]+)"/g)].map(m => m[1]).join('');
    for (const provider of ['claude', 'codex', 'orchestrator'] as const) {
      expect(paths(provider, 40)).toMatch(/a[\d.]+ [\d.]+ 0 1 0/);
      expect(paths(provider, 20).length).toBeLessThan(paths(provider, 40).length);
      expect(paths(provider, 24)).toBe(paths(provider, 20));
      expect(paths(provider, 72)).toBe(paths(provider, 40));
      for (const state of ['idle', 'unknown'] as const) expect(render({ provider, state })).toContain('is-quiet');
    }
    const marks = new Set((['claude', 'codex', 'orchestrator'] as const).map(p => paths(p, 40)));
    expect(marks.size).toBe(3);
    expect(render({ size: 72 })).not.toContain('<img');
  });

  it('draws a configured agent with Claude\'s mark under its own name', () => {
    const html = render({ variant: 'agent', label: 'Helper' });
    expect(html).toContain('data-variant="agent"');
    expect(html).toContain('aria-label="Helper"');
    expect(html.match(/ d="[^"]+"/g)).toEqual(render({}).match(/ d="[^"]+"/g));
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
});
