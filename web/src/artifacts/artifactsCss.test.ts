// The artifacts viewer's own overrides follow the widget kit's classes (release 1 renamed them):
// a check's or a task's whole words wrap, never cut off.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync(new URL('./artifacts.css', import.meta.url), 'utf8');

it('targets the kit, not the old widget classes', () => {
  expect(css).not.toMatch(/\.agui-(status|row|dot)/);
});
it('lets a check\'s label and detail and a task\'s step wrap', () => {
  expect(css).toMatch(/\.af-checks \.wk-label-text[^{]*\{[^}]*white-space: normal/);
  expect(css).toMatch(/\.af-checks \.wk-detail[^{]*\{[^}]*white-space: normal/);
  expect(css).toMatch(/\.wk-step-label[^{]*\{[^}]*white-space: normal/);
});
