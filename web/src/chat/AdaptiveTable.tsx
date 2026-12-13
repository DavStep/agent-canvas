import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Block, Inline } from './Markdown.tsx';
import { TablePreview } from './ChatMedia.tsx';
import { Inlines } from './MarkdownInlines.tsx';
import { MATRIX_CELLS, Plate, type MatrixState } from '../micro/MatrixGlyph.tsx';
import { HatchRule } from '../micro/HatchRule.tsx';
import { Carousel } from '../widgets/kit/Carousel.tsx';
import { Icon } from '../widgets/kit/Icon.tsx';

type Table = Extract<Block, { type: 'table' }>;

function textOf(nodes: Inline[]): string {
  return nodes.map(node => {
    if ('text' in node) return node.text;
    if (node.type === 'media') return node.media.label ?? node.media.kind;
    return textOf(node.children);
  }).join('');
}

/** Numeric tokens and compact labels don't qualify a table for cards, even if the grid scrolls. */
function presentation({ head, rows }: Table) {
  if (rows.length < 2 || head.length < 2) return 'grid';
  const totals = head.map(() => 0);
  let mixed = false;
  for (const row of rows) {
    for (const [column, cell] of row.entries()) {
      const words = textOf(cell).split(/\s+/u).filter(word => /\p{L}/u.test(word)).length;
      totals[column] = totals[column]! + words;
      if (words >= 4) mixed = true;
      if (totals[column]! > 8 * rows.length) return 'cards';
    }
  }
  return mixed ? 'measure' : 'grid';
}

function statusOf(text: string): MatrixState | undefined {
  if (/^(?:already in place|in place|implemented|completed?|supported|ready|done)\b/i.test(text)) return 'done';
  if (/^(?:partial(?:ly)?|in progress|planned|pending)\b/i.test(text)) return 'needs';
  if (/^(?:missing|not (?:yet |implemented|supported|available)|unsupported|blocked)\b/i.test(text)) return 'interrupted';
  return undefined;
}

function titleColumn(table: Table) {
  const label = textOf(table.head[0]!).trim();
  if (/^(capability|name|title|feature|item|task)$/i.test(label)) return 0;
  if (!/^(?:state|status)$/i.test(label) && !table.rows.every(row => {
    const text = textOf(row[0]!).trim();
    return text.split(/\s+/).length <= 4 && statusOf(text);
  })) return 0;
  const named = table.head.findIndex(cell => /^(capability|name|title|feature|item|task)$/i.test(textOf(cell).trim()));
  return named > 0 ? named : 1;
}

function Field({ cell, label, statusColumn }: { cell: Inline[]; label: Inline[]; statusColumn: boolean }) {
  const first = cell[0];
  const marked = first?.type === 'strong' ? first.children : statusColumn ? cell : [];
  const phrase = textOf(marked).trim();
  const state = phrase.split(/\s+/).length <= 8 ? statusOf(phrase) : undefined;
  return <div>
    <dt className="mlabel"><Inlines nodes={label} /></dt>
    <dd>{state && <span className={'md-table-state state-' + state}><Plate grid={{ n: 3, pitch: 5, r: 1.75 }} variant="status-plate" lit={MATRIX_CELLS[state]} /><Inlines nodes={marked} /></span>}
      <div><Inlines nodes={state ? (first?.type === 'strong' ? cell.slice(1) : []) : cell} /></div>
    </dd>
  </div>;
}

function RowCards({ table, initialPage, onPageChange }: { table: Table; initialPage: number; onPageChange(index: number): void }) {
  const preview = useContext(TablePreview);
  const title = titleColumn(table);
  const names = table.rows.map((row, i) => textOf(row[title]!).trim() || 'Row ' + (i + 1));
  const pages = table.rows.map((row, i) => <article className="md-row-card" key={i}>
    <div className="mlabel"><Inlines nodes={table.head[title]!} /></div>
    <h3>{row[title]!.length ? <Inlines nodes={row[title]!} /> : names[i]}</h3>
    {preview?.(table.source, i)}
    <HatchRule />
    <dl>{row.map((cell, col) => col === title ? null : <Field key={col} cell={cell} label={table.head[col]!}
      statusColumn={(col === 0 && title !== 0) || /^(?:status|state)$/i.test(textOf(table.head[col]!).trim())} />)}</dl>
  </article>);
  return <Carousel label="Table rows" pages={pages} names={names} initialPage={initialPage} onPageChange={onPageChange} />;
}

function TableViews({ table, measure, children }: { table: Table; measure: boolean; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const lastPage = useRef(0);
  const [overflow, setOverflow] = useState(false);
  const [view, setView] = useState<'cards' | 'table' | null>(null);
  const [copyResult, setCopyResult] = useState<'copied' | 'manual' | null>(null);
  // Measure the real formatted grid when it is visible. Once it overflows, its intrinsic minimum
  // width is enough to decide when to show it again, without keeping a hidden copy mounted.
  useLayoutEffect(() => {
    const box = host.current;
    if (!measure || !box || view) return;
    let minimum = 0;
    const check = () => {
      if (!box.clientWidth) return;
      const grid = box.querySelector<HTMLElement>(':scope > .md-table');
      if (grid) minimum = grid.scrollWidth > grid.clientWidth + 1
        ? grid.scrollWidth + grid.offsetWidth - grid.clientWidth : 0;
      setOverflow(box.clientWidth + 1 < minimum);
    };
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(box);
    return () => observer.disconnect();
  }, [measure, view]);

  const automatic = !measure || overflow;
  const cards = view ? view === 'cards' : automatic;
  async function copy() {
    try { await navigator.clipboard.writeText(table.source); setCopyResult('copied'); }
    catch { setCopyResult('manual'); }
  }
  return <div className="md-table-views" ref={host}>
    {(automatic || view) && <div className="md-table-tools">
      <button type="button" onClick={() => setView(cards ? 'table' : 'cards')}>
        <Icon name={cards ? 'table' : 'cards'} size={14} />{cards ? 'View as table' : 'View as cards'}
      </button>
      <button type="button" aria-label="Copy table as Markdown" onClick={copy}><Icon name="copy" size={14} />
        <span role="status">{copyResult === 'copied' ? 'Copied' : 'Copy Markdown'}</span>
      </button>
    </div>}
    {copyResult === 'manual' && <label className="md-table-manual">Copy the full Markdown table
      <textarea readOnly autoFocus value={table.source} onFocus={event => event.currentTarget.select()} />
    </label>}
    {cards ? <RowCards table={table} initialPage={lastPage.current} onPageChange={i => { lastPage.current = i; }} /> : children}
  </div>;
}

export function AdaptiveTable({ table, children }: { table: Table; children: ReactNode }) {
  const mode = presentation(table);
  if (mode === 'grid') return children;
  return <TableViews key={table.source} table={table} measure={mode === 'measure'}>{children}</TableViews>;
}
