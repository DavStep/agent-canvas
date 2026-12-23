import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PlanView } from '../shared/plans.ts';
import type { ZoneSize } from '../shared/zoneSize.ts';
import { Zone } from '../web/src/components/Zone.tsx';
import { session } from '../web/src/testSession.ts';

const orch = session({ id: 'orch', name: 'Orchestrator' });
const active = session({ id: 'build', name: 'Verify the new level layout', state: 'working', activity: 'Running layout checks',
  chatKind: 'task', model: 'GPT-5.4', subagents: [{ id: 'a', description: 'Layout checks', type: 'worker', state: 'working' }] });
const recent = session({ id: 'feedback', name: 'Review controller hints' });
const older = Array.from({ length: 18 }, (_, i) => session({ id: 'older-' + i, name: 'Earlier session ' + (i + 1) }));
const plan: PlanView = { owner: orch.id, title: 'Level review', done: 1, total: 2, createdAt: 0, updatedAt: 0, status: 'active', steps: [
  { id: 'layout', title: 'Update the layout', status: 'done', word: 'Done' },
  { id: 'check', title: 'Verify the changes', status: 'active', word: 'Working' },
] };
const noop = () => {};
function Fixture() {
  const [size, resize] = useState<ZoneSize | null>({ width: 800, minHeight: 96 });
  return <div className="board" style={{ position: 'relative', transformOrigin: '0 0' }}><Zone
    zone={{ id: 'wall', name: 'hold-the-wall', folder: 'wall', kind: 'folder', x: 0, y: 0, hueIndex: 1, icon: 'gamepad', size: size ?? undefined }}
    at={{ x: 16, y: 16 }} now={0} selectedId={null} onSelect={noop} onResize={resize}
    onTidy={noop} onMenu={noop} onExplore={noop} onNewSession={noop} projectFolder="wall"
    hasProjectChat projectChatId={orch.id} sessions={[orch, active, recent, ...older]} plans={new Map([[orch.id, plan]])}
    conversations={{ pins: [], messages: {}, manualZones: [] }} slots={{ columns: [[orch.id], [active.id], [recent.id]], earlier: older.map(s => s.id) }} />
  </div>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
