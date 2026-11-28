import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { focusLeaves, UpdateButton } from './TopBar.tsx';
import type { AppUpdateState } from '../../../shared/appUpdate.ts';

/** A stand-in for the menu's wrapper element: it contains the nodes listed. */
const menu = (...inside: object[]) => ({ contains: (n: unknown) => inside.includes(n as object) });

describe('focusLeaves', () => {
  const item = {};
  const outside = {};

  it('is true when focus moves to an element outside the menu', () => {
    expect(focusLeaves(menu(item), outside as EventTarget)).toBe(true);
  });

  it('is false when focus moves within the menu', () => {
    expect(focusLeaves(menu(item), item as EventTarget)).toBe(false);
  });

  it('is false when focus goes nowhere (an item replaced under it, or the window losing focus)', () => {
    expect(focusLeaves(menu(item), null)).toBe(false);
    expect(focusLeaves(null, outside as EventTarget)).toBe(false);
  });
});

describe('UpdateButton', () => {
  const html = (update?: AppUpdateState) => renderToStaticMarkup(createElement(UpdateButton, { update, onUpdate: () => {} }));

  it('shows only while there is something to update', () => {
    expect(html()).toBe('');
    expect(html({ status: 'current', failed: false })).toBe('');
    expect(html({ status: 'available', failed: false })).toMatch(/Update<span[^>]*> available<\/span>/);
  });

  it('cannot be pressed again while it builds, and offers a retry after a failed run', () => {
    const building = html({ status: 'updating', failed: false });
    expect(building).toContain('Updating…');
    expect(building).toContain('disabled');
    expect(html({ status: 'available', failed: true })).toContain('Retry update');
  });
});
