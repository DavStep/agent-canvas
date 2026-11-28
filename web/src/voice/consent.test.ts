import { describe, expect, it } from 'vitest';
import { consentOf, describeWrite, pendingGate, twoStepGate } from './consent.ts';

describe('consentOf', () => {
  it('hears a plain yes', () => {
    for (const t of ['Yes.', 'yeah go ahead', 'Sure, do it', 'okay', 'Confirm', 'yep']) expect(consentOf(t)).toBe('yes');
  });
  it('takes hesitation and questions as no, even beside a yes', () => {
    for (const t of ['no', 'Okay, but which one?', 'sure, but how much is it', 'yes wait', 'hmm, not sure', 'maybe later', "don't", 'Is that the right one?'])
      expect(consentOf(t)).toBe('no');
  });
  it('leaves other words unclear', () => {
    expect(consentOf('')).toBe('unclear');
    expect(consentOf('the garden one')).toBe('unclear');
  });
});

describe('describeWrite', () => {
  it('says what a task will do and where', () => {
    expect(describeWrite('start_task', { folder: '/Users/me/garden-sim', prompt: 'Fix the purchases screen' })).toBe('Start a task in garden-sim: “Fix the purchases screen”');
    expect(describeWrite('delete_zone', { id: 'custom:abc' })).toBe('Delete the zone abc');
  });
});

describe('twoStepGate (the realtime voice)', () => {
  const args = { folder: '/w/alpha', prompt: 'ship it' };
  it('holds the first call, and runs the second only after a yes since', () => {
    const g = twoStepGate();
    const heard = ['start a task in alpha to ship it'];
    expect(g.check('start_task', args, false, heard)).toBe('ask');
    // Confirmed with nothing said since: still asks.
    expect(g.check('start_task', { ...args, confirmed: true }, true, heard)).toBe('ask');
    heard.push('yes, go ahead');
    expect(g.check('start_task', { ...args, confirmed: true }, true, heard)).toBe('run');
    // Done: the next one asks again.
    expect(g.check('start_task', { ...args, confirmed: true }, true, heard)).toBe('ask');
  });
  it('a yes with hesitation, or a yes for something else, does not run it', () => {
    const g = twoStepGate();
    const heard: string[] = [];
    g.check('start_task', args, false, heard);
    heard.push('okay but which folder?');
    expect(g.check('start_task', { ...args, confirmed: true }, true, heard)).toBe('ask');
    heard.push('yes');
    expect(g.check('start_task', { ...args, prompt: 'something else', confirmed: true }, true, heard)).toBe('ask');
  });
  it('the last clear answer wins', () => {
    const g = twoStepGate();
    const heard: string[] = [];
    g.check('delete_zone', { id: 'z' }, false, heard);
    heard.push('yes', 'wait, no');
    expect(g.check('delete_zone', { id: 'z', confirmed: true }, true, heard)).toBe('ask');
  });
  it('a click on Confirm counts as the yes', () => {
    const g = twoStepGate();
    g.check('delete_zone', { id: 'z' }, false, []);
    expect(g.click()).toBe(true);
    expect(g.check('delete_zone', { id: 'z', confirmed: true }, true, [])).toBe('run');
  });
});

describe('pendingGate (the canvas agent in speech mode)', () => {
  it('settles on the next clear answer and passes other words on', () => {
    const settled: [string, boolean, string][] = [];
    const g = pendingGate((id, ok, reason) => settled.push([id, ok, reason]));
    g.open({ id: '1', tool: 'start_task', args: {}, label: 'Start a task in alpha' });
    expect(g.heard('the alpha one')).toBe(false);
    expect(settled).toEqual([]);
    expect(g.heard('yes please')).toBe(true);
    expect(settled).toEqual([['1', true, '']]);
    expect(g.pending).toBeNull();
  });
  it('a no says why, and a click settles it too', () => {
    const settled: [string, boolean, string][] = [];
    const g = pendingGate((id, ok, reason) => settled.push([id, ok, reason]));
    g.open({ id: '1', tool: 'delete_zone', args: {}, label: 'Delete the zone Ideas' });
    g.heard('no, keep it');
    expect(settled[0]![1]).toBe(false);
    expect(settled[0]![2]).toContain('delete the zone Ideas was not done');
    g.open({ id: '2', tool: 'delete_zone', args: {}, label: 'Delete the zone Ideas' });
    g.click(true);
    expect(settled[1]).toEqual(['2', true, '']);
  });
  it('a second request refuses the first', () => {
    const settled: [string, boolean, string][] = [];
    const g = pendingGate((id, ok, reason) => settled.push([id, ok, reason]));
    g.open({ id: '1', tool: 'a', args: {}, label: 'A' });
    g.open({ id: '2', tool: 'b', args: {}, label: 'B' });
    expect(settled).toEqual([['1', false, 'Another change was asked for first, so nothing was done.']]);
    g.cancelAll('The call ended.');
    expect(settled[1]).toEqual(['2', false, 'The call ended.']);
  });
});
