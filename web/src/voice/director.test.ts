import { describe, expect, it } from 'vitest';
import { createDirector, findSpoken, lastWordMatchEnd, targetKey, titleNames, type Target } from './director.ts';

const t = (kind: Target['kind'], id: string, name: string): Target => ({ key: targetKey(kind, id), kind, id, name });
const TARGETS: Target[] = [
  t('session', 's1', 'Purchases unavailable in production'),
  t('session', 's2', 'Deploy changes'),
  t('zone', 'folder:garden-sim', 'garden-sim'),
  t('zone', 'folder:garden-dashboard', 'garden-dashboard'),
  t('note', 'n1', 'Release checklist'),
];

describe('name matching', () => {
  it('a short name must be a whole word', () => {
    expect(lastWordMatchEnd('the deployment is done', 'dep')).toBe(-1);
    expect(lastWordMatchEnd('it is in alpha now', 'alpha')).toBe(14);
    expect(lastWordMatchEnd('reprint', 'print')).toBe(-1);
  });
  it('names a long title by its head and its telling words', () => {
    expect(titleNames('Purchases unavailable in production')).toContain('Purchases unavailable');
    expect(titleNames('garden-sim')).toContain('garden sim');
  });
  it('picks the thing named last in what was just said', () => {
    expect(findSpoken('First, deploy changes is done. Then purchases unavailable needs you', TARGETS)?.id).toBe('s1');
    expect(findSpoken('Purchases unavailable is waiting, and garden sim has two more', TARGETS)?.id).toBe('folder:garden-sim');
    expect(findSpoken('your release checklist', TARGETS)?.kind).toBe('note');
    expect(findSpoken('nothing here', TARGETS)).toBeNull();
  });
  it('does not take one zone for its neighbour', () => {
    expect(findSpoken('over in garden dashboard', TARGETS)?.id).toBe('folder:garden-dashboard');
  });
});

describe('createDirector', () => {
  it('lights up names as they are heard, once each', () => {
    const lit: string[] = [];
    const d = createDirector({ targets: () => TARGETS, focus: (x, src) => lit.push(`${src}:${x.id}`), now: () => 0 });
    d.onSaid('Deploy changes');
    d.onSaid('Deploy changes finished.');
    d.onSaid('Deploy changes finished. Purchases unavailable needs you');
    expect(lit).toEqual(['matcher:s2', 'matcher:s1']);
  });

  it("the model's pick lands when its clause is heard, and holds the matcher off", async () => {
    let clock = 0;
    const lit: string[] = [];
    const asked: string[][] = [];
    const d = createDirector({
      targets: () => TARGETS,
      ask: async (req) => { asked.push(req.clauses); return req.clauses.map((c) => (c.includes('waiting on you') ? 'session:s1' : null)); },
      focus: (x, src) => lit.push(`${src}:${x.id}`),
      now: () => clock,
    });
    const reply = 'Two things matter today. The one in production is waiting on you, deploy changes can wait.';
    d.onScript(reply, true);
    await Promise.resolve();
    await Promise.resolve();
    expect(asked).toEqual([['Two things matter today.', 'The one in production is waiting on you,', 'deploy changes can wait.']]);
    d.onSaid('Two things matter today. The one in production');
    expect(lit).toEqual(['director:s1']);
    // Within the hold, a name heard does not take the light away.
    clock = 1000;
    d.onSaid(reply);
    expect(lit).toEqual(['director:s1']);
  });

  it('drops answers for a reply that was replaced', async () => {
    const lit: string[] = [];
    const releases: ((v: (string | null)[]) => void)[] = [];
    const d = createDirector({
      targets: () => TARGETS,
      ask: () => new Promise((r) => { releases.push(r); }),
      focus: (x) => lit.push(x.id),
      now: () => 0,
    });
    d.onScript('The note about releases is short.', true);
    d.onSaid('');
    d.onScript('Something else entirely.', true);
    // The first reply's answer comes back late, after the second reply started.
    releases[0]!(['note:n1']);
    await Promise.resolve();
    d.onSaid('Something else entirely.');
    expect(lit).toEqual([]);
  });
});
