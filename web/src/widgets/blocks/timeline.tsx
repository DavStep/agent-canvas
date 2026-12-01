// Timeline: steps with their state as a dot (done, active breathing, pending a ring, failed), and
// a progress bar. Bound to a session, it is that run so far, live.
import type { Block } from '../../../../shared/widgets/schema.ts';
import { stateLine } from '../../agui/sessions.ts';
import { ProgressBar } from '../kit/Progress.tsx';
import { Dot } from '../kit/Row.tsx';
import { useWidgetData } from '../data.tsx';

type Step = { label: string; status: 'done' | 'active' | 'pending' | 'failed'; detail?: string };
const TONE = { done: 'ok', active: 'busy', pending: 'pending', failed: 'error' } as const;

export function TimelineBlock({ block, animate }: { block: Extract<Block, { type: 'timeline' }>; animate: boolean }) {
  const data = useWidgetData();
  let steps: Step[] = block.steps ?? [];
  if (block.session) {
    const s = data?.snapshot?.sessions.find((x) => x.id === block.session) ?? null;
    if (!s) return <p className="wk-fallback">That session is not on the canvas any more.</p>;
    const st = stateLine(s);
    steps = [
      { label: s.lastPrompt ? `Asked: ${s.lastPrompt.slice(0, 90)}` : 'Started', status: 'done' },
      ...(s.recentSteps ?? []).map((r): Step => ({ label: r.label, status: r.status === 'failed' ? 'failed' : r.status === 'running' ? 'active' : 'done' })),
      ...(s.state === 'working' && !(s.recentSteps ?? []).some((r) => r.status === 'running') ? [{ label: s.activity ?? 'Working', status: 'active' as const }] : []),
      ...(s.state !== 'working' ? [{ label: st.word, status: s.interruption ? 'failed' as const : st.tone === 'warn' ? 'active' as const : 'done' as const }] : []),
    ];
  }
  return (
    <div className="wk-timeline">
      {block.progress && <ProgressBar done={block.progress.done} total={block.progress.total} animate={animate} />}
      {steps.length > 0 && <ol className="wk-steps">{steps.map((st, i) => (
        <li key={i} className={`wk-step is-${st.status}`} style={{ '--i': i } as React.CSSProperties}>
          <Dot tone={TONE[st.status]} /><span className="wk-step-label">{st.label}</span>
          {st.detail && <small>{st.detail}</small>}
        </li>
      ))}</ol>}
    </div>
  );
}
