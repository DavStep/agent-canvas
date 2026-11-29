import { expect, it } from 'vitest';
import type { RunView } from '../../../shared/runs.ts';
import type { ZoneLayout } from '../../../shared/types.ts';
import { session } from '../testSession.ts';
import { boardGrouping } from './boardGrouping.ts';

it('folds local members while preserving external dependencies and later turns', () => {
  const zone: ZoneLayout = { id:'folder:a', name:'A', folder:'a', kind:'folder', x:0, y:0, hueIndex:1 };
  const groups = [{ zone, cards:['shared','ready','new-work','final','outside'].map(id =>
    session({ id, state:id === 'new-work' ? 'working' : 'idle', stateSince:20 })) }];
  const run: RunView = { id:'run', folder:'a', node:'final', target:{ kind:'session', id:'final' },
    edges:['shared','ready','new-work'].map(from => ({ from, state:'done' })), createdAt:1, startedAt:5,
    by:'owner', handOff:false, mode:'all', status:'started', reason:'Started', prompt:'Verify',
    board:{ title:'Install', zoneId:'removed-custom-zone', result:{ at:10, text:'Verified' } } };
  const other: RunView = { ...run, board:undefined, id:'other', node:'outside', edges:[{ from:'shared', state:'working' }] };
  const grouping = boardGrouping([run, other], groups);
  expect(grouping.byZone.get(zone.id)?.map(r => r.id)).toEqual(['run']);
  expect(grouping.cardsByZone.get(zone.id)?.map(s => s.id)).toEqual(['shared','new-work','outside']);
  expect(grouping.folded.get('ready')?.id).toBe('run');
});
