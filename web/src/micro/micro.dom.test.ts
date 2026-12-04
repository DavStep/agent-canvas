// @vitest-environment jsdom
// Micrographics: a state plate draws its whole grid and lights only its state's shape (so the
// shape says the state with motion off), and a rolling count always holds just the current figure
// and rolls the way the count went.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MATRIX_CELLS, MATRIX_CORE, MatrixGlyph, ProviderGlyph, type MatrixState } from './MatrixGlyph.tsx';
import { Roll } from './Roll.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('MatrixGlyph', () => {
  it('draws a 3 × 3 plate per state; the full plates (needs you, answered, done, unchecked, to look at) share a shape and differ by colour and motion', () => {
    const shapes = new Map<string, MatrixState[]>();
    for (const state of Object.keys(MATRIX_CELLS) as MatrixState[]) {
      act(() => root.render(createElement(MatrixGlyph, { state })));
      const svg = host.querySelector('svg')!;
      expect(svg.classList.contains(`is-${state}`)).toBe(true);
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.querySelectorAll('circle')).toHaveLength(9);
      const lit = [...svg.querySelectorAll('circle')].flatMap((c, i) => c.classList.contains('on') ? [i] : []);
      expect(lit.sort((a, b) => a - b)).toEqual([...MATRIX_CELLS[state]].sort((a, b) => a - b));
      shapes.set(lit.join(), [...(shapes.get(lit.join()) ?? []), state]);
    }
    expect([...shapes.values()].filter(s => s.length > 1)).toEqual([['needs', 'answered', 'done', 'unchecked', 'look']]);
  });

  it('draws each provider as a distinct static character on the same plate', () => {
    const patterns = new Set<string>();
    for (const provider of ['codex', 'claude', 'dot'] as const) {
      act(() => root.render(createElement(ProviderGlyph, { provider })));
      const plate = host.querySelector(`svg.mx-${provider}`)!;
      const cells = [...plate.querySelectorAll('circle')];
      expect(cells).toHaveLength(25);
      expect(plate.getAttribute('aria-hidden')).toBe('true');
      expect(plate.getAttribute('viewBox')).toBe('0 0 15 15');
      const pattern = cells.filter(cell => cell.classList.contains('on'));
      expect(pattern.length).toBeGreaterThan(1);
      patterns.add(pattern.map(cell => cells.indexOf(cell)).join(','));
    }
    expect(patterns.size).toBe(3);
  });

  it('numbers the working ring in walking order', () => {
    act(() => root.render(createElement(MatrixGlyph, { state: 'working' })));
    const ks = [...host.querySelectorAll<SVGCircleElement>('circle.on')].map(c => Number(c.style.getPropertyValue('--k')));
    expect(ks.sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('has a plate for every status the chat shows, each in drawing order, and marks the cell its motion picks out', () => {
    expect(Object.keys(MATRIX_CELLS).sort()).toEqual(['answered', 'done', 'idle', 'interrupted', 'look', 'needs', 'unchecked', 'working']);
    for (const [state, cells] of Object.entries(MATRIX_CELLS) as [MatrixState, readonly number[]][]) {
      expect(new Set(cells).size).toBe(cells.length);
      act(() => root.render(createElement(MatrixGlyph, { state })));
      const circles = [...host.querySelectorAll<SVGCircleElement>('circle')];
      cells.forEach((cell, k) => expect(circles[cell]!.style.getPropertyValue('--k')).toBe(String(k)));
      // Every dot knows its diagonal, for the done plate's fill.
      expect(circles).toHaveLength(9);
      expect(circles[8]!.style.getPropertyValue('--d')).toBe('4');
      const core = MATRIX_CORE[state];
      expect([...host.querySelectorAll('circle.core')].map((c) => circles.indexOf(c as SVGCircleElement))).toEqual(core === undefined ? [] : [core]);
      if (core !== undefined) expect(cells).toContain(core);
    }
  });
});

describe('Roll', () => {
  const figure = () => host.querySelector('.roll-n')!;
  it('stands still at first, then rolls up for more and down for fewer, holding only the current figure', () => {
    act(() => root.render(createElement(Roll, { value: 3, className: 'n' })));
    expect(host.querySelector('.roll.n')!.textContent).toBe('3');
    expect(figure().hasAttribute('data-dir')).toBe(false);
    act(() => root.render(createElement(Roll, { value: 4, className: 'n' })));
    expect(host.querySelector('.roll')!.textContent).toBe('4');
    expect(figure().getAttribute('data-dir')).toBe('up');
    act(() => root.render(createElement(Roll, { value: 2, className: 'n' })));
    expect(figure().getAttribute('data-dir')).toBe('down');
    expect(host.querySelectorAll('.roll-n')).toHaveLength(1);
  });
});
