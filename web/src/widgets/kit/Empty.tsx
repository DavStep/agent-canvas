import type { CSSProperties } from 'react';
// What a block shows with nothing to draw: the shapes it will have (a ghost grid or ghost rows)
// and one line saying why. Loading is the same shapes, announced, shown only after --t-wait so a
// quick read never flashes them (docs/motion.md, "Lists and loading").
export function Empty({ text, shape, loading }: { text: string; shape: 'rows' | 'chart' | 'grid'; loading?: boolean }) {
  return (
    <div className={`wk-empty is-${shape}${loading ? ' is-loading' : ''}`} {...(loading ? { role: 'status', 'aria-busy': true } : {})}>
      <div className="wk-ghost" aria-hidden="true">{[0, 1, 2].map((i) => <span key={i} style={{ '--i': i } as CSSProperties} />)}</div>
      <p className="wk-empty-text">{text}</p>
    </div>
  );
}
