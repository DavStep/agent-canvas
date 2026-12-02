import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Card } from '../web/src/components/Card.tsx';
import { session } from '../web/src/testSession.ts';
import { setWorkflowStateForTest } from '../web/src/workflows/store.ts';

const release = session({ id: 'release', name: 'Push all, new version', chatKind: 'infra',
  outcome: { kind: 'verified', declared: true, where: { at: 'released', version: 'v0.1.7' } } });
const cases = [
  release,
  session({ id: 'check', name: 'Verify build', chatKind: 'infra', state: 'working' }),
  session({ id: 'tests', name: 'Run tests', chatKind: 'infra', lastAnswer: 'Tests failed.' }),
  session({ id: 'approval', name: 'Install release', chatKind: 'infra', state: 'needs_you', need: 'permission' }),
  session({ id: 'retry', name: 'Retry checks', chatKind: 'infra' }),
];
setWorkflowStateForTest({ runs: [{ id: 'ship', workflowId: 'ship', name: 'Ship build', task: 'Ship build', folder: 'fixture',
  by: 'owner', createdAt: 0, reason: '', status: 'blocked', steps: [{ id: 'test', node: 'retry', index: 0, title: 'Check',
    state: 'failed', reason: 'Tests failed', actions: ['retry', 'skip'], review: false, after: [], provider: 'codex', safety: 'auto' }] }] });

function Fixture() {
  const [selected, select] = useState('');
  return <main className="board" data-glass-zones="" style={{ position: 'relative', padding: 24, width: 650, height: 300 }}>
    <section className="zone" style={{ position: 'relative', display: 'flex', flexWrap: 'wrap', alignItems: 'start', gap: 16, padding: 20 }}>
      {cases.map(s => <Card key={s.id} session={s} selected={s.id === selected} now={0} onSelect={select} />)}
    </section>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
