// Facts as a data sheet lists them: a fixed column of small mono labels, each beside its value
// (micro.css .kv). See docs/motion.md, "Micrographics".
import { Fragment, type ReactNode } from 'react';

export type KVRow = readonly [label: ReactNode, value: ReactNode];

export function KV({ rows, className }: { rows: readonly KVRow[]; className?: string }) {
  return (
    <dl className={className ? `kv ${className}` : 'kv'}>
      {rows.map(([label, value], i) => (
        <Fragment key={i}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
