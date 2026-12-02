// A development page for board plans (docs/plans.md): an orchestrator's card with its plan, the
// plan at the foot of a chat, and every step glyph, drawn from invented sessions so it can be
// checked in a plain headless browser (plans.browser.test.ts). The app's build does not include it.
import '../theme.css';
import '../app.css';
import '../chat/chat.css';
import '../agent/agent.css';
import '../micro/micro.css';
import './plans.css';
import '../motion.css';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { planView, STATUS_WORD, type StepStatus } from '../../../shared/plans.ts';
import { Zone } from '../components/Zone.tsx';
import { session } from '../testSession.ts';
import { OrchestratorCard } from '../components/OrchestratorCard.tsx';
import { ChatPlan, StepGlyph } from './PlanChecklist.tsx';
import { PREVIEW_NOW, previewContext, previewPlans } from './previewData.ts';

const STATUSES: StepStatus[] = ['done', 'active', 'needs_you', 'pending', 'blocked', 'failed', 'skipped'];

function Preview() {
  const [round, setRound] = useState(0);
  const ctx = previewContext(round);
  const [main, second, art, cal] = previewPlans(round).map((p) => planView(p, ctx));
  const [calChat, setCalChat] = useState(false);
  const open = (id: string) => console.info(`open:${id}`);
  const orchestrator = ctx.sessions.find((s) => s.id === 'orch')!;
  return (
    <main className="plans-preview" style={{ display: 'grid', gap: 32, padding: 32, gridTemplateColumns: '300px 680px', alignItems: 'start' }}>
      <section className="zone" data-col="card" style={{ position: 'relative', padding: 16, borderRadius: 18, background: 'var(--sidebar)' }}>
        <OrchestratorCard ref={() => {}} cardId="orch" zoneName="agent-canvas" session={orchestrator} registered selected={false} hit="" now={PREVIEW_NOW}
          onOpen={() => console.info('card')} plan={main} onOpenStep={open} />
        <div style={{ height: 16 }} />
        <OrchestratorCard ref={() => {}} cardId="orch-2" zoneName="hostly" session={{ ...orchestrator, id: 'orch-2' }} registered selected={false} hit="" now={PREVIEW_NOW}
          onOpen={() => console.info('card')} plan={second} onOpenStep={open} />
        <div style={{ height: 16 }} />
        <OrchestratorCard ref={() => {}} cardId="orch-3" zoneName="style" session={{ ...orchestrator, id: 'orch-3' }} registered selected={false} hit="" now={PREVIEW_NOW}
          onOpen={() => console.info('card')} plan={art} onOpenStep={open} />
        <div style={{ height: 16 }} />
        <OrchestratorCard ref={() => {}} cardId="orch-4" zoneName="calendar" session={{ ...orchestrator, id: 'orch-4', lastAnswer: 'Calendar sync is fixed and merged.' }} registered selected={false} hit="" now={PREVIEW_NOW}
          onOpen={() => console.info('card')} plan={cal} onOpenStep={open} />
      </section>
      <section data-col="chat" style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 24, background: 'var(--background)', borderRadius: 12 }}>
        <ChatPlan plan={main!} onOpen={open} />
        <ChatPlan plan={second!} onOpen={open} />
        <ChatPlan plan={art!} onOpen={open} />
        {calChat && <ChatPlan plan={cal!} onOpen={open} />}
        <ul className="plans-legend" style={{ display: 'flex', flexWrap: 'wrap', gap: 16, listStyle: 'none', padding: '0 32px', color: 'var(--muted)', font: '12px var(--font-sans)' }}>
          {STATUSES.map((s) => <li key={s} style={{ display: 'flex', gap: 6, alignItems: 'center' }}><StepGlyph status={s} />{STATUS_WORD[s]}</li>)}
        </ul>
        <button type="button" className="t-btn outline" style={{ margin: '0 32px 24px', justifySelf: 'start', width: 'max-content' }} onClick={() => setRound((r) => r + 1)}>Advance</button>
        <button type="button" className="t-btn outline" style={{ margin: '0 32px 24px', width: 'max-content' }} onClick={() => setCalChat(true)}>Open the calendar chat</button>
      </section>
    </main>
  );
}

// Two occupied board slots exercise the grid and placement that a standalone checklist omits.
function AdjacentCards() {
  const worker = session({ id: 'worker', name: 'Claude-to-Codex worker takeover', provider: 'codex', state: 'working',
    stateSince: PREVIEW_NOW - 38 * 60_000, model: 'Astra 6.2 High', activity: 'Checking the browser fixture',
    recentSteps: [{ kind: 'command', label: 'git diff', status: 'done', durationMs: 200 }] });
  const owner = session({ id: 'owner', name: 'Orchestrator' });
  const plan = planView({
    owner: owner.id, title: 'Ship the session status fix and worker takeover separately', createdAt: PREVIEW_NOW, updatedAt: PREVIEW_NOW,
    steps: [
      { id: '1', title: 'Fix the reproduced status mismatch and verify the indicator transitions', set: 'done' },
      { id: '2', title: 'Merge and push the verified status fix to main', set: 'done' },
      { id: '3', title: 'Implement Claude-to-Codex takeover and verify the original QA runs once', chat: worker.id },
      { id: '4', title: 'Merge and push the verified takeover feature to main', set: 'pending' },
    ],
  }, { sessions: [owner, worker], runs: [] });
  return <div className="board">
    <Zone zone={{ id: 'project', name: 'Project', kind: 'folder', folder: 'project', x: 0, y: 0, hueIndex: 0 }}
      at={{ x: 16, y: 16 }} sessions={[owner, worker]} hasProjectChat projectChatId={owner.id}
      slots={{ columns: [[], [worker.id]], earlier: [] }} plans={new Map([[owner.id, plan]])}
      now={PREVIEW_NOW} selectedId={worker.id} onSelect={id => console.info(`open:${id}`)} />
  </div>;
}

createRoot(document.getElementById('root')!).render(<StrictMode>
  {new URLSearchParams(location.search).has('adjacent') ? <AdjacentCards /> : <Preview />}
</StrictMode>);
