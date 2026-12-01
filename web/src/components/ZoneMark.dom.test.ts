// @vitest-environment jsdom
// A zone's icon is a 5 × 5 dot plate: every dot drawn, only its shape lit, and each icon its own shape.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ZONE_ICONS } from '../../../shared/zoneAppearance.ts';
import { ZONE_DOTS, ZoneMark } from './ZoneMark.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('ZoneMark', () => {
  it('has a 5 × 5 plate for every zone icon, each a different shape', () => {
    expect(Object.keys(ZONE_DOTS).sort()).toEqual([...ZONE_ICONS].sort());
    const shapes = new Set<string>();
    for (const icon of ZONE_ICONS) {
      const rows = ZONE_DOTS[icon];
      expect(rows).toHaveLength(5);
      for (const row of rows) expect(row).toMatch(/^[#.]{5}$/);
      expect(rows.join('')).toContain('#');
      shapes.add(rows.join(''));
    }
    expect(shapes.size).toBe(ZONE_ICONS.length);
  });

  it('draws all 25 dots and lights only the icon\'s shape, keeping its name for the tests and the picker', () => {
    for (const icon of ZONE_ICONS) {
      act(() => root.render(createElement(ZoneMark, { icon })));
      const svg = host.querySelector('svg.zone-mark')!;
      expect(svg.getAttribute('data-icon')).toBe(icon);
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      const dots = [...svg.querySelectorAll('circle')];
      expect(dots).toHaveLength(25);
      const lit = dots.map(d => (d.classList.contains('on') ? '#' : '.')).join('');
      expect(lit).toBe(ZONE_DOTS[icon].join(''));
    }
  });

  it('falls back to the square', () => {
    act(() => root.render(createElement(ZoneMark, {})));
    expect(host.querySelector('svg')!.getAttribute('data-icon')).toBe('square');
  });
});
