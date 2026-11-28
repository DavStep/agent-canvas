import { describe, expect, it } from 'vitest';
import { NEW_THREAD, requestTitle, threadTitle } from './threadTitle.ts';

describe('threadTitle', () => {
  it('is "New thread" until a message names the thread', () => {
    expect(threadTitle(null)).toBe(NEW_THREAD);
    expect(threadTitle('')).toBe(NEW_THREAD);
    expect(threadTitle('   \nsecond line')).toBe(NEW_THREAD);
  });

  it('turns a request into a short command, the politeness taken off', () => {
    expect(threadTitle('Can you show me the bills in draft?')).toBe('Show bills in draft');
    expect(threadTitle('hey so i would like to give us a report by zone please')).toBe('Give report by zone');
    expect(threadTitle('What needs me right now?\nand more')).toBe('What needs me right now');
  });

  it('keeps a word too few to make a title as it was said, and cuts a long one short', () => {
    expect(requestTitle('hello')).toBe('');
    expect(threadTitle('Hello')).toBe('Hello');
    const long = threadTitle(`Please ${'summarise every session in the payments zone '.repeat(3)}`);
    expect(long.length).toBeLessThanOrEqual(61);
    expect(long.endsWith('…')).toBe(true);
  });
});
