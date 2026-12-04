// @vitest-environment jsdom
// Micrographics primitives: the pure helpers behind them (a barcode from an id, heat levels,
// halftone radii) and that each draws with the right role, name and number of marks.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { barcodeMarks, DotBarcode } from './DotBarcode.tsx';
import { DOT_GLYPHS, DotGlyph, type DotGlyphName } from './DotGlyph.tsx';
import { DotHeatmap, heatLevels } from './DotHeatmap.tsx';
import { HalftoneImage, halftoneRadii, lumaGrid } from './HalftoneImage.tsx';
import { HatchRule } from './HatchRule.tsx';
import { KV } from './KV.tsx';
import { OrbitDiagram } from './OrbitDiagram.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('barcodeMarks', () => {
  it('is a pure function of the id', () => {
    expect(barcodeMarks('session-42', 32, 2)).toEqual(barcodeMarks('session-42', 32, 2));
  });

  it('gives different ids different strips', () => {
    const ids = ['a', 'b', 'session-1', 'session-2', 'codex:019a', 'acp:7', ''];
    const strips = new Set(ids.map(id => JSON.stringify(barcodeMarks(id, 32, 1))));
    expect(strips.size).toBe(ids.length);
  });

  it('stays within its length, one unit apart, in its rows, using the allowed widths', () => {
    for (const id of ['x', 'session-42', 'a much longer identifier than most', '🙂']) {
      for (const length of [5, 16, 32, 64]) {
        const marks = barcodeMarks(id, length, 2);
        expect(marks.length).toBeGreaterThan(0);
        for (const row of [0, 1]) {
          const inRow = marks.filter(m => m.row === row);
          expect(inRow.length).toBeGreaterThan(0);
          inRow.forEach((m, i) => {
            expect(m.x).toBeGreaterThanOrEqual(0);
            expect(m.w).toBeGreaterThan(0);
            expect(m.x + m.w).toBeLessThanOrEqual(length);
            const next = inRow[i + 1];
            if (next) expect(next.x).toBeGreaterThanOrEqual(m.x + m.w + 1);
          });
        }
        expect(marks.every(m => m.row === 0 || m.row === 1)).toBe(true);
      }
    }
    // Uncut marks are a dot or a dash of 2, 3 or 5.
    const widths = new Set(barcodeMarks('session-42', 400, 1).slice(0, -1).map(m => m.w));
    expect([...widths].every(w => [1, 2, 3, 5].includes(w))).toBe(true);
  });

  it('continues the same sequence into its second row', () => {
    const one = barcodeMarks('session-42', 32, 1);
    const two = barcodeMarks('session-42', 32, 2);
    expect(two.filter(m => m.row === 0)).toEqual(one);
    expect(two.filter(m => m.row === 1).map(m => ({ ...m, row: 0 }))).not.toEqual(one);
  });
});

describe('heatLevels', () => {
  it('is all zero when nothing happened', () => {
    expect(heatLevels([[0, 0], [0, 0]])).toEqual([[0, 0], [0, 0]]);
    expect(heatLevels([])).toEqual([]);
  });

  it('puts the busiest cell at 4 and the rest at ceil(v / max * 4)', () => {
    expect(heatLevels([[0, 1, 2, 3, 4], [5, 8, 10, 20, 0]])).toEqual([[0, 1, 1, 1, 1], [1, 2, 2, 4, 0]]);
    expect(heatLevels([[7, 7]])).toEqual([[4, 4]]);
  });

  it('reads a negative or missing amount as nothing', () => {
    expect(heatLevels([[-3, Number.NaN, 2]])).toEqual([[0, 0, 4]]);
  });
});

describe('halftone', () => {
  it('grows a dot with darkness: maxR * sqrt(1 - lum)', () => {
    expect(halftoneRadii([[0, 1], [.75, .5]], 2)).toEqual([[2, 0], [1, 2 * Math.SQRT1_2]]);
  });

  it('clamps luminance outside 0 to 1, and reads a missing one as paper', () => {
    expect(halftoneRadii([[-1, 2, Number.NaN]], 1)).toEqual([[1, 0, 0]]);
  });

  it('reads an RGBA buffer as luminance on white paper', () => {
    const black = [0, 0, 0, 255], white = [255, 255, 255, 255], clear = [0, 0, 0, 0], green = [0, 255, 0, 255];
    const lum = lumaGrid([...black, ...white, ...clear, ...green], 2);
    expect(lum[0]).toEqual([0, 1]);
    expect(lum[1]![0]).toBe(1);
    expect(lum[1]![1]).toBeCloseTo(.7152);
  });

  it('is an image with its alt text, and draws nothing before the picture is read', () => {
    act(() => root.render(createElement(HalftoneImage, { src: 'data:image/png;base64,', alt: 'Owner portrait', cells: 16 })));
    const svg = host.querySelector('svg.htone')!;
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('Owner portrait');
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    expect(svg.querySelectorAll('circle')).toHaveLength(0);
  });
});

describe('DotHeatmap', () => {
  const values = [[0, 1, 2], [3, 4, 0], [8]];

  it('draws one dot per cell, levels as classes, now in the accent, as one named image', () => {
    act(() => root.render(createElement(DotHeatmap, { values, label: 'Turns this week', now: [1, 1], rowLabels: ['Mon', '', 'Wed'], colLabels: ['A', 'B', 'C'], legend: true })));
    const fig = host.querySelector('.dheat')!;
    expect(fig.getAttribute('role')).toBe('img');
    expect(fig.getAttribute('aria-label')).toBe('Turns this week');
    const dots = [...fig.querySelectorAll<SVGCircleElement>('.dheat-plot circle')];
    expect(dots).toHaveLength(7);
    expect(fig.querySelectorAll('.dheat-plot .is-now')).toHaveLength(1);
    expect(dots[4]!.classList.contains('is-now')).toBe(true);
    expect(dots.map(d => [...d.classList].find(c => /^l\d$/.test(c)) ?? 'now')).toEqual(['l0', 'l1', 'l1', 'l2', 'now', 'l0', 'l4']);
    // Empty cells are pin-pricks.
    expect(Number(dots[0]!.getAttribute('r'))).toBeLessThan(Number(dots[1]!.getAttribute('r')));
    // Dots switch on in reading order.
    expect(dots.map(d => d.style.getPropertyValue('--i'))).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    expect(fig.querySelectorAll('.dheat-rows span')).toHaveLength(3);
    expect(fig.querySelectorAll('.dheat-cols span')).toHaveLength(3);
    const legend = fig.querySelector('.dheat-legend.mlabel')!;
    expect(legend.textContent).toBe('LessMore');
    expect(legend.querySelectorAll('circle')).toHaveLength(4);
  });

  it('caps the switch-on order at 40 and leaves out what it was not given', () => {
    act(() => root.render(createElement(DotHeatmap, { values: [Array.from({ length: 60 }, (_, i) => i)], label: 'Busy' })));
    const dots = [...host.querySelectorAll<SVGCircleElement>('.dheat-plot circle')];
    expect(dots).toHaveLength(60);
    expect(dots.at(-1)!.style.getPropertyValue('--i')).toBe('40');
    expect(host.querySelector('.dheat-legend, .dheat-rows, .dheat-cols, .is-now')).toBeNull();
  });
});

describe('DotBarcode', () => {
  it('draws one rounded mark per barcode mark, hidden unless named', () => {
    act(() => root.render(createElement(DotBarcode, { id: 'session-42', rows: 2, unit: 4 })));
    const svg = host.querySelector('svg.dbar')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.hasAttribute('role')).toBe(false);
    expect(svg.getAttribute('width')).toBe('128');
    expect(svg.getAttribute('height')).toBe('12');
    const rects = [...svg.querySelectorAll('rect')];
    const marks = barcodeMarks('session-42', 32, 2);
    expect(rects).toHaveLength(marks.length);
    expect(rects.every(r => r.getAttribute('rx') === '2' && r.getAttribute('height') === '4')).toBe(true);
    expect(rects.map(r => Number(r.getAttribute('width')))).toEqual(marks.map(m => m.w * 4));

    act(() => root.render(createElement(DotBarcode, { id: 'session-42', label: 'Session 42' })));
    const named = host.querySelector('svg.dbar')!;
    expect(named.getAttribute('role')).toBe('img');
    expect(named.getAttribute('aria-label')).toBe('Session 42');
    expect(named.hasAttribute('aria-hidden')).toBe(false);
  });
});

describe('OrbitDiagram', () => {
  it('draws its dotted rings, a centre, and each body with a leader and a label, named by its bodies', () => {
    const bodies = [
      { label: 'Plan', ring: 1, angle: 30 },
      { label: 'Build', ring: 2, angle: 200, tone: '--live' },
      { label: 'Ship', ring: 3, angle: 300 },
    ];
    act(() => root.render(createElement(OrbitDiagram, { size: 240, rings: 3, bodies, label: 'Run' })));
    const svg = host.querySelector('svg.morbit')!;
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('Run: Plan, Build, Ship');
    const rings = svg.querySelectorAll('.morbit-ring');
    expect(rings).toHaveLength(3);
    expect(svg.querySelectorAll('.morbit-ring.is-outer')).toHaveLength(1);
    expect(rings[2]!.classList.contains('is-outer')).toBe(true);
    expect([...rings].every(r => r.getAttribute('stroke-dasharray') === '0 1')).toBe(true);
    const groups = [...svg.querySelectorAll<SVGGElement>('.morbit-body')];
    expect(groups).toHaveLength(3);
    expect(groups.map(g => g.querySelector('text.mlabel')!.textContent)).toEqual(['Plan', 'Build', 'Ship']);
    expect(groups.every(g => g.querySelectorAll('.morbit-leader').length === 1 && g.querySelectorAll('.morbit-dot').length === 1)).toBe(true);
    expect(groups.map(g => g.style.getPropertyValue('--i'))).toEqual(['0', '1', '2']);
    expect(groups[1]!.style.getPropertyValue('--tone')).toBe('var(--live)');
    expect(groups[0]!.style.getPropertyValue('--tone')).toBe('');
    // Labels go out to the side their body is on.
    expect(groups.map(g => g.querySelector('text')!.getAttribute('text-anchor'))).toEqual(['start', 'end', 'end']);
    // The centre takes --dot-now unless given a tone.
    expect(svg.querySelector<SVGGElement>('.morbit-centre')!.style.getPropertyValue('--tone')).toBe('');
    act(() => root.render(createElement(OrbitDiagram, { size: 240, rings: 2, bodies: [], center: '--orb-warning' })));
    expect(host.querySelector<SVGGElement>('.morbit-centre')!.style.getPropertyValue('--tone')).toBe('var(--orb-warning)');
  });
});

describe('KV and HatchRule', () => {
  it('lists key–value rows as a definition list', () => {
    act(() => root.render(createElement(KV, { rows: [['Model', 'Opus'], ['Branch', 'main']] })));
    const dl = host.querySelector('dl.kv')!;
    expect([...dl.querySelectorAll('dt')].map(e => e.textContent)).toEqual(['Model', 'Branch']);
    expect([...dl.querySelectorAll('dd')].map(e => e.textContent)).toEqual(['Opus', 'main']);
  });

  it('is a hidden horizontal rule', () => {
    act(() => root.render(createElement(HatchRule)));
    const hr = host.querySelector('hr.hatch')!;
    expect(hr.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('DotGlyph', () => {
  const names = Object.keys(DOT_GLYPHS) as DotGlyphName[];

  it('has every pictogram asked for, each distinct, each in range and drawn once per cell', () => {
    expect(names.sort()).toEqual(['branch', 'check', 'chip', 'clock', 'download', 'eye', 'folder', 'globe', 'key', 'link', 'model', 'pin', 'plan', 'terminal']);
    const patterns = new Set<string>();
    for (const name of names) {
      const cells = DOT_GLYPHS[name];
      expect(new Set(cells).size).toBe(cells.length);
      expect(cells.every(c => Number.isInteger(c) && c >= 0 && c < 25)).toBe(true);
      expect(cells.length).toBeGreaterThan(3);
      patterns.add([...cells].sort((a, b) => a - b).join());
    }
    expect(patterns.size).toBe(names.length);
    // None is a provider's character (codex's >_ in particular).
    expect(patterns.has([0, 6, 12, 16, 20, 23, 24].join())).toBe(false);
  });

  it('draws each on the 5 × 5 plate, lit in its pattern, as decoration', () => {
    for (const name of names) {
      act(() => root.render(createElement(DotGlyph, { name })));
      const svg = host.querySelector('svg')!;
      expect(svg.classList.contains('mx')).toBe(true);
      expect(svg.classList.contains(`dg-${name}`)).toBe(true);
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      const circles = [...svg.querySelectorAll('circle')];
      expect(circles).toHaveLength(25);
      const lit = circles.flatMap((c, i) => c.classList.contains('on') ? [i] : []);
      expect(lit).toEqual([...DOT_GLYPHS[name]].sort((a, b) => a - b));
    }
  });
});
