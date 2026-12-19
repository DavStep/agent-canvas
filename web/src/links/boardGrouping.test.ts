import { expect, it } from 'vitest';
import type { RunView } from '../../../shared/runs.ts';
import type { ZoneLayout } from '../../../shared/types.ts';
import { session } from '../testSession.ts';
import { boardGrouping, parentSlots } from './boardGrouping.ts';

it('keeps local members folded through external dependencies and later turns', () => {
  const zone: ZoneLayout = { id:'folder:a', name:'A', folder:'a', kind:'folder', x:0, y:0, hueIndex:1 };
  const groups = [{ zone, cards:['shared','ready','new-work','final','outside'].map(id =>
    session({ id, state:id === 'new-work' ? 'working' : 'idle', stateSince:20 })) }];
  const run: RunView = { id:'run', folder:'a', node:'final', target:{ kind:'session', id:'final' },
    edges:['shared','ready','new-work'].map(from => ({ from, state:'done' })), createdAt:1, startedAt:5,
    by:'owner', handOff:false, mode:'all', status:'started', reason:'Started', prompt:'Verify',
    board:{ title:'Install', zoneId:'removed-custom-zone', result:{ at:10, text:'Verified' } } };
  const other: RunView = { ...run, board:undefined, id:'other', node:'outside', edges:[{ from:'shared', state:'working' }] };
  const grouping = boardGrouping([{ ...run, edges:[...run.edges, run.edges[0]!, { from:'final', state:'done' }] }, other], groups);
  expect(grouping.boards.get('run')?.edges).toEqual(run.edges);
  expect(grouping.byZone.get(zone.id)?.map(r => r.id)).toEqual(['run']);
  expect(grouping.cardsByZone.get(zone.id)?.map(s => s.id)).toEqual(['outside']);
  expect(grouping.folded.get('shared')?.id).toBe('run');
  expect(grouping.folded.get('new-work')?.id).toBe('run');
  const slots = { columns: [['shared'], ['new-work', 'outside']], earlier: ['ready','final'] };
  expect(parentSlots(slots, grouping.folded)).toEqual({ columns: [['outside']], earlier: [] });
  expect(slots.columns).toEqual([['shared'], ['new-work', 'outside']]);
  expect(slots.earlier).toEqual(['ready','final']);
  expect(grouping.folded.get('ready')?.id).toBe('run');
});
