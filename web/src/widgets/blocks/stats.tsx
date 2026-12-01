// Stats: up to six figures side by side; each counts to its value on arrival.
import type { Block } from '../../../../shared/widgets/schema.ts';
import { NumText } from '../kit/Num.tsx';
import { Dot } from '../kit/Row.tsx';

export function StatsBlock({ block, animate }: { block: Extract<Block, { type: 'stats' }>; animate: boolean }) {
  return (
    <dl className="wk-stats" data-n={block.items.length}>
      {block.items.map((s, i) => (
        <div key={i} className={`wk-stat${s.tone ? ` is-${s.tone}` : ''}`}>
          <dt title={s.label}>{s.tone && s.tone !== 'info' && <Dot tone={s.tone} />}<span>{s.label}</span></dt>
          <dd><NumText text={s.value} animate={animate} className="wk-metric" /></dd>
          {s.detail && <span className="wk-stat-detail">{s.detail}</span>}
        </div>
      ))}
    </dl>
  );
}
