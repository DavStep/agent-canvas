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
import { OrchestratorCard } from '../components/OrchestratorCard.tsx';
import { ChatPlan, StepGlyph } from './PlanChecklist.tsx';
import { PREVIEW_NOW, previewContext, previewPlans } from './previewData.ts';

const STATUSES: StepStatus[] = ['done', 'active', 'needs_you', 'pending', 'blocked', 'failed', 'skipped'];

function Preview() {
  const [round, setRound] = useState(0);
  const ctx = previewContext(round);
  const [main, second] = previewPlans(round).map((p) => planView(p, ctx));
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
      </section>
      <section data-col="chat" style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 24, background: 'var(--background)', borderRadius: 12 }}>
        <ChatPlan plan={main!} onOpen={open} />
        <ChatPlan plan={second!} onOpen={open} />
        <ul className="plans-legend" style={{ display: 'flex', flexWrap: 'wrap', gap: 16, listStyle: 'none', padding: '0 32px', color: 'var(--muted)', font: '12px var(--font-sans)' }}>
          {STATUSES.map((s) => <li key={s} style={{ display: 'flex', gap: 6, alignItems: 'center' }}><StepGlyph status={s} />{STATUS_WORD[s]}</li>)}
        </ul>
        <button type="button" className="t-btn outline" style={{ margin: '0 32px 24px', justifySelf: 'start', width: 'max-content' }} onClick={() => setRound((r) => r + 1)}>Advance</button>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Preview /></StrictMode>);
