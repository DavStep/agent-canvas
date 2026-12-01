// A fraction done as a bar: the fill grows from the start on arrival and to each new value after
// (transform only, motion.css). The words say it without the bar: "3 of 5".
import type { CSSProperties } from 'react';
import { NumText } from './Num.tsx';

export function ProgressBar({ done, total, animate, label }: { done: number; total: number; animate: boolean; label?: string }) {
  const p = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0;
  return (
    <div className="wk-progress">
      <div className="wk-progress-words">
        <span>{label ?? <><NumText text={String(done)} animate={animate} /> of {total}</>}</span>
        <span className="wk-progress-pct"><NumText text={`${Math.round(p * 100)}%`} animate={animate} /></span>
      </div>
      <div className="wk-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(done, total)}>
        <span className="wk-progress-fill" data-arrive={animate ? '' : undefined} style={{ '--p': p } as CSSProperties} />
      </div>
    </div>
  );
}
