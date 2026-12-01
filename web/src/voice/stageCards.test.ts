import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WidgetDataProvider, type WidgetData } from '../widgets/data.tsx';
import { FIXTURE_LAYOUT, FIXTURE_NOW, FIXTURE_SNAPSHOT, fixtureUsage } from '../widgets/fixtures.ts';
import { factsFor } from './stageFacts.ts';
import { StageCardBody } from './StageOverlay.tsx';
import type { StageCard } from './stage.ts';

const data: WidgetData = { snapshot: FIXTURE_SNAPSHOT, layout: FIXTURE_LAYOUT, now: FIXTURE_NOW, ask: () => {}, usageFor: fixtureUsage };
const body = (card: StageCard) => renderToStaticMarkup(h(WidgetDataProvider, { value: data },
  h(StageCardBody, { card, facts: factsFor(card, FIXTURE_SNAPSHOT, FIXTURE_LAYOUT, card.kind === 'usage' ? fixtureUsage(card.period) : null, FIXTURE_NOW) })));

describe('the stage draws its own cards with the widget kit', () => {
  it('a zone card: counting figures and kit rows, no old stage classes', () => {
    const out = body({ id: 'zone', kind: 'zone', ref: 'z-shop', period: '7d', pinned: false, touched: 0 });
    expect(out).toContain('wk-stats');
    expect(out).toContain('wk-row is-warn');
    expect(out).not.toMatch(/stage-facts|stage-rows/);
  });
  it('the frame already shows the title, so the body does not repeat it', () => {
    expect(body({ id: 'session', kind: 'session', ref: 's2', period: '7d', pinned: false, touched: 0 })).not.toContain('wk-card-head');
  });
  it('sits in a kit stage shell and block, so the kit\'s width rules and stage sizes apply', () => {
    const out = body({ id: 'usage', kind: 'usage', ref: null, period: '7d', pinned: false, touched: 0 });
    expect(out).toMatch(/^<div class="wk-shell is-stage"[^>]*><div class="wk-body"><div class="wk-block is-usage"/);
  });
  it('a usage card draws the kit column chart', () => {
    expect(body({ id: 'usage', kind: 'usage', ref: null, period: '7d', pinned: false, touched: 0 })).toContain('wk-col');
  });
});
