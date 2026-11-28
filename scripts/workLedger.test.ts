import { describe, expect, it } from 'vitest';
import { HEADER, parseLedger, upsert, without } from './workLedger.ts';

describe('WORK.txt', () => {
  it('reads entries, skips comments and blank lines, and keeps lines it cannot read apart', () => {
    const text = `${HEADER}\nfeat/a | pending | planet animation; waits on the globe work\n\nfeat/b|DONE|top bar merged\nfeat/c pending\n`;
    const l = parseLedger(text);
    expect(l.entries).toEqual([
      { branch: 'feat/a', status: 'pending', note: 'planet animation; waits on the globe work' },
      { branch: 'feat/b', status: 'done', note: 'top bar merged' },
    ]);
    expect(l.unreadable).toEqual([{ line: HEADER.split('\n').length + 4, text: 'feat/c pending' }]);
  });

  it('starts a new file with its header, and puts an entry in place of the same branch\'s', () => {
    const first = upsert('', { branch: 'feat/a', status: 'pending', note: 'half done' });
    expect(first.startsWith(HEADER)).toBe(true);
    expect(first.endsWith('feat/a | pending | half done\n')).toBe(true);
    const second = upsert(upsert(first, { branch: 'feat/b', status: 'pending', note: 'x' }), { branch: 'feat/a', status: 'done', note: 'merged' });
    expect(parseLedger(second).entries).toEqual([
      { branch: 'feat/a', status: 'done', note: 'merged' },
      { branch: 'feat/b', status: 'pending', note: 'x' },
    ]);
  });

  it('drops the entries asked for and keeps everything else', () => {
    const text = upsert(upsert('', { branch: 'feat/a', status: 'done', note: 'm' }), { branch: 'feat/b', status: 'pending', note: 'p' });
    const left = without(text, (e) => e.status === 'done');
    expect(parseLedger(left).entries.map((e) => e.branch)).toEqual(['feat/b']);
    expect(left.startsWith(HEADER.trimEnd().split('\n')[0]!)).toBe(true);
  });
});
