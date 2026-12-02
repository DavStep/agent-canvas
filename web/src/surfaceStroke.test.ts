// The glass edge shared by session cards, zones, the chat dock and every side panel, Settings'
// cards and Run output (--pane-stroke), and the holographic notes' rim (--glass-rim). The owner
// asked for it a touch darker everywhere that surface shows; Increase Contrast keeps the brighter
// edge, and forced colors draw solid system edges, so no surface loses its outline.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const SRC = __dirname;
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');
const opacities = (svg: string) => [...svg.matchAll(/stop-opacity="([\d.]+)"/g)].map(m => Number(m[1]));
const alphas = (gradient: string) => [...gradient.matchAll(/\/ (\d+)%\)/g)].map(m => Number(m[1]));
const token = (css: string, name: string) => css.match(new RegExp(`${name}:([^;]+);`))?.[1] ?? '';

it('the glass edge is a touch darker than its Increase Contrast copy, never gone', () => {
  const quiet = opacities(read('components/glass-rim.svg'));
  const strong = opacities(read('components/glass-rim-contrast.svg'));
  expect(quiet).toHaveLength(strong.length);
  quiet.forEach((a, i) => {
    expect(a).toBeLessThan(strong[i]!);
    expect(a).toBeGreaterThanOrEqual(strong[i]! * .6);
  });
  // The same outline, only fainter.
  const shape = (svg: string) => svg.replace(/stop-opacity="[\d.]+"/g, '');
  expect(shape(read('components/glass-rim.svg'))).toBe(shape(read('components/glass-rim-contrast.svg')));
});

it('Increase Contrast restores the brighter edges, and the holographic rim follows the same step', () => {
  const theme = read('theme.css');
  const [base, contrast] = theme.split('@media (prefers-contrast: more)');
  expect(token(base!, '--pane-stroke')).toContain('glass-rim.svg');
  expect(token(base!, '--pane-stroke-contrast')).toContain('glass-rim-contrast.svg');
  expect(token(contrast!, '--pane-stroke')).toContain('var(--pane-stroke-contrast)');
  const quiet = alphas(token(base!, '--glass-rim')), strong = alphas(token(contrast!, '--glass-rim'));
  expect(quiet).toHaveLength(strong.length);
  quiet.forEach((a, i) => expect(a).toBeLessThan(strong[i]!));
});

it('surfaces on the glass take their edge from the token, never a copy of the rim', () => {
  for (const f of (readdirSync(SRC, { recursive: true }) as string[]).filter(f => f.endsWith('.css'))) {
    const css = read(f);
    expect(css, f).not.toMatch(/border-image:\s*url\(/);
    if (f !== 'theme.css') expect(css, f).not.toMatch(/glass-rim(-contrast)?\.svg/);
  }
});
