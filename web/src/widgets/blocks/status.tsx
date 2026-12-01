// Status: sessions from the live canvas (rows follow it, sliding to their new place), or literal
// rows. A session's row opens its chat.
import { useRef } from 'react';
import type { Block } from '../../../../shared/widgets/schema.ts';
import { matchSessions, stateLine } from '../../agui/sessions.ts';
import { useAgui } from '../../agui/useAgui.tsx';
import { Empty } from '../kit/Empty.tsx';
import { useFlip } from '../kit/motion.ts';
import { Row, type Tone } from '../kit/Row.tsx';
import { useWidgetData } from '../data.tsx';

export function StatusBlock({ block }: { block: Extract<Block, { type: 'status' }> }) {
  const data = useWidgetData();
  const agui = useAgui();
  const list = useRef<HTMLUListElement>(null);
  const open = (id: string) => void agui?.client.perform('open_panel', { panel: 'session', id });
  const rows = block.sessions
    ? matchSessions(data?.snapshot?.sessions ?? [], data?.layout ?? null, block.sessions).map((s) => {
      const st = stateLine(s);
      return { key: s.id, label: s.name || 'Untitled session', detail: st.word + (s.activity && st.tone === 'busy' ? ` · ${s.activity}` : ''), tone: st.tone as Tone, session: s.id as string | null };
    })
    : (block.items ?? []).map((r, i) => ({ key: `${i}:${r.label}`, label: r.label, detail: r.detail ?? '', tone: (r.tone ?? 'idle') as Tone, session: r.session ?? null }));
  useFlip(list, rows.map((r) => r.key));
  if (rows.length === 0) return <Empty shape="rows" text={block.sessions ? 'None right now.' : 'Nothing to show.'} />;
  return (
    <ul ref={list} className="wk-rows" data-live={block.sessions ? '' : undefined}>
      {rows.map((r, i) => (
        <li key={r.key} data-key={r.key} style={{ '--i': i } as React.CSSProperties}>
          <Row tone={r.tone === 'info' ? 'info' : r.tone} label={r.label} detail={r.detail}
            {...(r.session ? { onClick: () => open(r.session!), title: 'Open its chat' } : {})} />
        </li>
      ))}
    </ul>
  );
}
