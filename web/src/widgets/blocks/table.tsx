// Table: numbers right-aligned in tabular figures; eight rows, then the rest on request, so a
// widget never scrolls inside.
import { useState } from 'react';
import type { Block } from '../../../../shared/widgets/schema.ts';
import { formatValue } from '../kit/format.ts';

export const TABLE_ROWS = 8;

export function TableBlock({ block }: { block: Extract<Block, { type: 'table' }> }) {
  const [all, setAll] = useState(false);
  const numeric = new Set(block.numeric ?? block.columns.map((_, i) => i).filter((i) => block.rows.length > 0 && block.rows.every((r) => typeof r[i] === 'number')));
  const rows = all ? block.rows : block.rows.slice(0, TABLE_ROWS);
  return (
    <div className="wk-table-wrap">
      <table className="wk-table">
        <thead><tr>{block.columns.map((c, i) => <th key={i} className={numeric.has(i) ? 'is-num' : undefined} scope="col" title={c}><span className="wk-th">{c}</span></th>)}</tr></thead>
        <tbody>{rows.map((r, j) => (
          <tr key={j}>{block.columns.map((_, i) => {
            const v = r[i];
            return <td key={i} className={numeric.has(i) ? 'is-num' : undefined} title={typeof v === 'string' && v.length > 40 ? v : undefined}>{typeof v === 'number' ? formatValue(v) : v ?? ''}</td>;
          })}</tr>
        ))}</tbody>
      </table>
      {block.rows.length > TABLE_ROWS && (
        <button type="button" className="wk-link" aria-expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? 'Show fewer rows' : `Show all ${block.rows.length} rows`}
        </button>
      )}
    </div>
  );
}
