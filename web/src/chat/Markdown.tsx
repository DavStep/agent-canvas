// A small Markdown subset, safe by construction: the text is parsed into plain blocks and
// inlines, and React writes them as text. Media is rendered with native controls, and
// web and mail links open externally. Local files use native controls in completed replies.
// Supported: headings, paragraphs, bullet and numbered lists, block quotes, rules, fenced code
// with its language, GFM tables (with column alignment), **strong**, *em*, `code`, [links](https://…),
// <https://…> and bare URLs in the text (never inside code), and <details> with its <summary>.
// A known session's id becomes a chip that opens its chat (sessionLinks.tsx).
import { memo, useContext, type ReactNode } from 'react';
import { chatFileLink, citationPath } from '../../../shared/chatFiles.ts';
import { mediaLink, mediaLinkPattern, type ChatMedia } from '../../../shared/chatMedia.ts';
import { ReplyItem } from './ChatFile.tsx';
import { HiddenMedia, MediaLabel, TablePreview } from './ChatMedia.tsx';
import { Inlines, Link } from './MarkdownInlines.tsx';
import { AdaptiveTable } from './AdaptiveTable.tsx';

export type Inline =
  | { type: 'media'; media: ChatMedia }
  | { type: 'file'; file: string; label: string; citation: boolean; children: Inline[] }
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong'; children: Inline[] }
  | { type: 'em'; children: Inline[] }
  | { type: 'link'; href: string; children: Inline[] };

export type Block =
  | { type: 'heading'; level: number; children: Inline[] }
  | { type: 'para'; children: Inline[] }
  /** `start`: an ordered list's first number when it is not 1 (a list resumed after a paragraph).
      Each item's `sub` holds what is indented under it: nested lists, further paragraphs, code. */
  | { type: 'list'; ordered: boolean; start?: number; items: { children: Inline[]; sub: Block[] }[] }
  | { type: 'quote'; children: Inline[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'pre'; text: string }
  | { type: 'table'; source: string; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  /** A folded section, as a reply writes it in HTML: <details><summary>…</summary> … </details>. */
  | { type: 'details'; open: boolean; summary: Inline[]; children: Block[] }
  | { type: 'rule' };

export type Align = 'left' | 'center' | 'right' | null;

/** The link target if it is an absolute http(s) URL or a mailto: address, else null. */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (!/^(https?:\/\/|mailto:)/i.test(href)) return null;
  try {
    const url = new URL(href);
    if (url.protocol === 'mailto:') return url.pathname !== '' ? href : null;
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '' ? href : null;
  } catch {
    return null;
  }
}

// A bare URL starts at a word boundary and runs to whitespace or a character no URL in prose has.
const BARE_URL = /(?<![\w@/.:-])(?:https?:\/\/|mailto:)[^\s<>"'`]+/gi;
const TRAILING = /[.,:;!?'"*_~]$/;

/** Drops what prose put after a URL: a full stop or comma, and a closing bracket it never opened. */
export function trimUrl(url: string): string {
  let u = url;
  for (;;) {
    if (TRAILING.test(u)) { u = u.slice(0, -1); continue; }
    const close = u.at(-1);
    const open = close === ')' ? '(' : close === ']' ? '[' : close === '}' ? '{' : null;
    if (open && u.split(open).length < u.split(close!).length) { u = u.slice(0, -1); continue; }
    return u;
  }
}

/** Plain text with its http(s) and mailto URLs as links; the rest stays text. */
export function linkify(src: string): Inline[] {
  const out: Inline[] = [];
  const text = (t: string) => {
    if (t === '') return;
    const last = out[out.length - 1];
    if (last?.type === 'text') last.text += t;
    else out.push({ type: 'text', text: t });
  };
  let at = 0;
  for (const m of src.matchAll(BARE_URL)) {
    const raw = trimUrl(m[0]);
    const href = safeHref(raw);
    if (!href) continue;
    text(src.slice(at, m.index));
    out.push({ type: 'link', href, children: [{ type: 'text', text: raw }] });
    at = m.index + raw.length;
  }
  text(src.slice(at));
  return out;
}

// Code spans first, then links (<autolinks>, [text](url) and bare URLs), strong, em. `_em_` only
// between non-word characters, so snake_case stays. A URL found first is a link before any
// emphasis, so the underscores in https://x.test/a_b_ stay in it.
const INLINE = new RegExp([
  /(`+)([\s\S]*?[^`])\1(?!`)/.source,
  /<((?:https?:\/\/|mailto:)[^\s<>]+)>/.source,
  mediaLinkPattern.source,
  BARE_URL.source,
  /\*\*(?=\S)([\s\S]+?)\*\*|__(?=\S)([\s\S]+?)__|\*(?=[^\s*])([^*\n]+?)\*|(?<![\w])_(?=[^\s_])([^_\n]+?)_(?![\w])/.source,
].join('|'), 'gi');

/** Inline Markdown. Inside a link's own text (`links` false) no URL becomes a second link. */
export function parseInline(src: string, links = true): Inline[] {
  const out: Inline[] = [];
  const text = (t: string) => {
    if (t === '') return;
    const last = out[out.length - 1];
    if (last?.type === 'text') last.text += t;
    else out.push({ type: 'text', text: t });
  };
  // Its own copy: parseInline recurses, and a shared lastIndex would be lost.
  const re = new RegExp(INLINE);
  let at = 0;
  for (let m = re.exec(src); m !== null; m = re.exec(src)) {
    text(src.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[2] !== undefined) out.push({ type: 'code', text: m[2].replace(/^ (.*) $/s, '$1') });
    else if (m[3] !== undefined) {
      const href = links ? safeHref(m[3]) : null;
      if (href) out.push({ type: 'link', href, children: [{ type: 'text', text: m[3] }] });
      else text(m[0]);
    } else if (m[4] !== undefined) {
      const media = links ? mediaLink(m[5] ?? '', m[4]) : null;
      if (media) { out.push({ type: 'media', media }); continue; }
      const target = m[5] ?? '';
      const delivery = links ? chatFileLink(target, m[4]) : null;
      const file = delivery ?? (links ? citationPath(target) : null);
      if (file) { out.push({ type: 'file', file, label: m[4], citation: true, children: parseInline(m[4], false) }); continue; }
      const href = safeHref(target.startsWith('<') ? target.slice(1, -1) : target);
      if (href && links) out.push({ type: 'link', href, children: parseInline(m[4], false) });
      else out.push(...parseInline(m[4], links));
    } else if (m[6] !== undefined || m[7] !== undefined) out.push({ type: 'strong', children: parseInline(m[6] ?? m[7]!, links) });
    else if (m[8] !== undefined || m[9] !== undefined) out.push({ type: 'em', children: parseInline(m[8] ?? m[9]!, links) });
    else {
      // A bare URL, without what the sentence put after it.
      const raw = trimUrl(m[0]);
      const href = links ? safeHref(raw) : null;
      if (href) out.push({ type: 'link', href, children: [{ type: 'text', text: raw }] });
      else text(raw);
      at = m.index + raw.length;
      re.lastIndex = at;
    }
  }
  text(src.slice(at));
  return out;
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^\s*([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const TABLE = /^\s*\|/;
const DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const DETAILS = /^\s{0,3}<details(\s+open)?\s*>(.*)$/i;
const SUMMARY = /^\s*<summary>([\s\S]*?)<\/summary>\s*(.*)$/i;

/** A <details> section starting at lines[i]: its <summary> (on the same line or the next) and
    what follows up to its own </details>, read as Markdown of its own. Without a closing tag it
    runs to the end. Tags inside the summary are dropped, never drawn. */
function readDetails(lines: string[], i: number, breaks: boolean): { block: Block; end: number } | null {
  const open = DETAILS.exec(lines[i]!);
  if (!open) return null;
  let rest = open[2]!;
  let at = i;
  if (rest.trim() === '' && at + 1 < lines.length && SUMMARY.test(lines[at + 1]!)) rest = lines[++at]!;
  const summary = SUMMARY.exec(rest);
  const body: string[] = [];
  if (summary) rest = summary[2]!;
  let depth = 1;
  let end = lines.length - 1;
  const take = (line: string): boolean => {
    // Count nested sections so an inner </details> does not close this one.
    const tags = line.matchAll(/<(\/?)details\b[^>]*>/gi);
    for (const t of tags) {
      depth += t[1] ? -1 : 1;
      if (depth === 0) { body.push(line.slice(0, t.index)); return true; }
    }
    body.push(line);
    return false;
  };
  let closed = rest.trim() !== '' && take(rest);
  if (closed) end = at;
  for (let k = at + 1; !closed && k < lines.length; k++) if (take(lines[k]!)) { closed = true; end = k; }
  const label = (summary?.[1] ?? '').replace(/<[^>]*>/g, '').trim();
  return {
    block: { type: 'details', open: Boolean(open[1]), summary: parseInline(label === '' ? 'Details' : label), children: markdownToSafe(body.join('\n'), breaks) },
    end,
  };
}

/** A table row's cells: split on pipes, but not an escaped \| or one inside a `code span`. */
export function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  let tick = 0; // the length of the backtick run that opened the code span we are in, else 0
  for (let i = 0; i < row.length; i++) {
    const c = row[i]!;
    if (c === '\\' && row[i + 1] === '|') { cell += '|'; i++; continue; }
    if (c === '`') {
      let run = 1;
      while (row[i + run] === '`') run++;
      if (tick === 0 && row.indexOf('`'.repeat(run), i + run) !== -1) tick = run;
      else if (tick === run) tick = 0;
      cell += '`'.repeat(run);
      i += run - 1;
      continue;
    }
    if (c === '|' && tick === 0) { cells.push(cell.trim()); cell = ''; continue; }
    cell += c;
  }
  cells.push(cell.trim());
  return cells;
}

function alignOf(cell: string): Align {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  return left && right ? 'center' : right ? 'right' : left ? 'left' : null;
}

/** A GFM table starting at lines[i], if lines[i] is a header and the next line its delimiter. */
function readTable(lines: string[], i: number): { block: Block; end: number } | null {
  const header = lines[i]!;
  const delimiter = lines[i + 1];
  if (!header.includes('|') || delimiter === undefined || !DELIMITER.test(delimiter)) return null;
  if (!delimiter.includes('|') && !TABLE.test(header)) return null;
  const head = splitRow(header);
  const marks = splitRow(delimiter);
  if (head.length !== marks.length) return null;
  const width = head.length;
  const fit = (cells: string[]) => Array.from({ length: width }, (_, k) => parseInline(cells[k] ?? ''));
  const rows: Inline[][][] = [];
  let end = i + 1;
  for (; end + 1 < lines.length; end++) {
    const next = lines[end + 1]!;
    if (next.trim() === '' || !next.includes('|') || FENCE.test(next) || HEADING.test(next) || QUOTE.test(next)) break;
    rows.push(fit(splitRow(next)));
  }
  return { block: { type: 'table', source: lines.slice(i, end + 1).join('\n'), align: marks.map(alignOf), head: fit(head), rows }, end };
}

const indentOf = (line: string): number => (/^[ \t]*/.exec(line)![0]).replace(/\t/g, '    ').length;

/** A list from line `at`: its items at the first item's indent, the ones a blank line separates
    included, and under each item what is indented deeper (a nested list, a paragraph, code), read
    as Markdown of its own. Answers the list and its last line. */
function readList(lines: string[], at: number, breaks: boolean): { block: Extract<Block, { type: 'list' }>; end: number } {
  const first = ITEM.exec(lines[at]!)!;
  const base = indentOf(lines[at]!);
  const ordered = /\d/.test(first[1]!);
  const start = ordered ? Number.parseInt(first[1]!, 10) : 1;
  const sameList = (line: string) => {
    const m = ITEM.exec(line);
    return m !== null && /\d/.test(m[1]!) === ordered && indentOf(line) < base + 2;
  };
  const nested = (line: string) => line.trim() !== '' && indentOf(line) >= base + 2;
  const items: { text: string; sub: string[] }[] = [{ text: first[2]!, sub: [] }];
  let end = at;
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i]!;
    const item = items[items.length - 1]!;
    if (line.trim() === '') {
      // A blank line ends the list unless an item of it, or more of this item, follows.
      let next = i + 1;
      while (next < lines.length && lines[next]!.trim() === '') next++;
      if (next < lines.length && (sameList(lines[next]!) || nested(lines[next]!))) { if (item.sub.length > 0) item.sub.push(''); continue; }
      break;
    }
    if (sameList(line)) { items.push({ text: ITEM.exec(line)![2]!, sub: [] }); end = i; continue; }
    if (nested(line)) {
      // Deeper text right under the item's line continues it; anything after a blank line, a
      // nested item or a fence is the item's own Markdown.
      const continues = item.sub.length === 0 && !ITEM.test(line) && !FENCE.test(line) && lines[i - 1]!.trim() !== '';
      if (continues) item.text += breaks ? `\n${line.trim()}` : ` ${line.trim()}`;
      else item.sub.push(line);
      end = i;
      continue;
    }
    break;
  }
  const dedent = (sub: string[]) => {
    const cut = Math.min(...sub.filter((l) => l.trim() !== '').map(indentOf));
    return sub.map((l) => l.replace(/\t/g, '    ').slice(Math.min(cut, indentOf(l)))).join('\n');
  };
  return {
    block: { type: 'list', ordered, ...(ordered && start !== 1 ? { start } : {}),
      items: items.map((it) => ({ children: parseInline(it.text), sub: it.sub.length > 0 ? markdownToSafe(dedent(it.sub), breaks) : [] })) },
    end,
  };
}

/** Markdown → blocks. Never throws; anything it does not know is a paragraph of text. With
    `breaks`, a paragraph keeps its single line breaks (a message the owner typed reads as typed). */
export function markdownToSafe(src: string, breaks = false): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length > 0) blocks.push({ type: 'para', children: parseInline(para.join(breaks ? '\n' : ' ')) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      const close = new RegExp(`^\\s{0,3}${fence[1]![0] === '`' ? '`' : '~'}{${fence[1]!.length},}\\s*$`);
      for (i++; i < lines.length && !close.test(lines[i]!); i++) body.push(lines[i]!);
      blocks.push({ type: 'code', lang: fence[2] ?? '', text: body.join('\n') });
      continue;
    }
    if (line.trim() === '') { flush(); continue; }
    const details = readDetails(lines, i, breaks);
    if (details) { flush(); blocks.push(details.block); i = details.end; continue; }
    const heading = HEADING.exec(line);
    if (heading) { flush(); blocks.push({ type: 'heading', level: heading[1]!.length, children: parseInline(heading[2]!) }); continue; }
    if (RULE.test(line) && para.length === 0) { blocks.push({ type: 'rule' }); continue; }
    const item = ITEM.exec(line);
    if (item) {
      flush();
      const list = readList(lines, i, breaks);
      blocks.push(list.block);
      i = list.end;
      continue;
    }
    const quote = QUOTE.exec(line);
    if (quote) {
      flush();
      const body = [quote[1]!];
      for (; i + 1 < lines.length && QUOTE.test(lines[i + 1]!); i++) body.push(QUOTE.exec(lines[i + 1]!)![1]!);
      blocks.push({ type: 'quote', children: parseInline(body.join(' ')) });
      continue;
    }
    const table = readTable(lines, i);
    if (table) { flush(); blocks.push(table.block); i = table.end; continue; }
    // Pipe-led lines with no delimiter row under them stay as they were written.
    if (TABLE.test(line) && para.length === 0) {
      const body = [line];
      for (; i + 1 < lines.length && TABLE.test(lines[i + 1]!); i++) body.push(lines[i + 1]!);
      blocks.push({ type: 'pre', text: body.join('\n') });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

/** Plain text, such as the owner's own message, with its URLs clickable. */
export function LinkedText({ text }: { text: string }): ReactNode {
  return linkify(text).map((n, i) => (n.type === 'link'
    ? <Link key={i} href={n.href}>{(n.children[0] as { text: string }).text}</Link>
    : (n as { text: string }).text));
}

const alignClass = (a: Align) => (a ? `is-${a}` : undefined);

/** A reply's table. Wide ones scroll sideways inside their frame, reachable from the keyboard. */
function Table({ table }: { table: Extract<Block, { type: 'table' }> }) {
  const preview = useContext(TablePreview);
  return (
    <div className="md-table" role="region" aria-label="Table" tabIndex={0}>
      <table>
        <thead>
          <tr>{table.head.map((cell, k) => <th key={k} scope="col" className={alignClass(table.align[k] ?? null)}><Inlines nodes={cell} /></th>)}</tr>
        </thead>
        {table.rows.length > 0 && (
          <tbody>
            {table.rows.map((row, j) => (
              <tr key={j}>{row.map((cell, k) => <td key={k} className={alignClass(table.align[k] ?? null)}>
                <Inlines nodes={cell} />{preview?.(table.source, j, k)}
              </td>)}</tr>
            ))}
          </tbody>
        )}
      </table>
    </div>
  );
}

/** Headings stay small inside a reply: # is an h3, the rest h4. */
const headingTag = (level: number) => (level <= 1 ? 'h3' : 'h4');

/** Blocks as elements; a list item's own blocks draw inside it. */
function Blocks({ blocks }: { blocks: Block[] }): ReactNode {
  const cards = useContext(ReplyItem) !== null;
  const hidden = useContext(HiddenMedia);
  return blocks.map((b, i) => {
    switch (b.type) {
          case 'heading': {
            const H = headingTag(b.level);
            return <H key={i}><Inlines nodes={b.children} /></H>;
          }
          case 'para':
            // A row of links moved to the gallery should not leave its separators behind.
            if (hidden?.size && b.children.some(n => n.type === 'media') && b.children.every(n =>
              n.type === 'media' ? hidden.has(n.media.src) : n.type === 'text' && /^[\s·|•]*$/.test(n.text))) return null;
            return <p key={i}><Inlines nodes={b.children} /></p>;
          case 'list': {
            const L = b.ordered ? 'ol' : 'ul';
            const files = cards && !b.ordered && b.items.every(it =>
              !it.sub.length && it.children.length === 1 && it.children[0]?.type === 'file' && !it.children[0].citation);
            return <L key={i} className={files ? 'md-file-list' : undefined} start={b.start}>{b.items.map((item, j) => (
              <li key={j}><Inlines nodes={item.children} />{item.sub.length > 0 && <Blocks blocks={item.sub} />}</li>
            ))}</L>;
          }
          case 'quote': return <blockquote key={i}><Inlines nodes={b.children} /></blockquote>;
          case 'code':
            return <pre key={i} className="md-code" data-lang={b.lang || undefined}><code>{b.text}</code></pre>;
          case 'pre': return <pre key={i} className="md-code"><code>{b.text}</code></pre>;
          case 'table': return cards
            ? <MediaLabel.Provider key={i} value="table"><AdaptiveTable table={b}><Table table={b} /></AdaptiveTable></MediaLabel.Provider>
            : <Table key={i} table={b} />;
          case 'rule': return <hr key={i} />;
          case 'details':
            return <details key={i} className="md-details" open={b.open}>
              <summary><Inlines nodes={b.summary} /></summary>
              <div className="md"><Blocks blocks={b.children} /></div>
            </details>;
        }
  });
}

// Apply the turn's choices to the fresh syntax tree, never consume state
// during React rendering. Repeated references keep their inline link.
function markDeliveries(blocks: Block[], files: Map<string, string>) {
  const visit = (nodes: Inline[]) => {
    for (const node of nodes) {
      if (node.type === 'file' && files.get(node.file) === node.label) {
        node.citation = false;
        files.delete(node.file);
      } else if (node.type === 'strong' || node.type === 'em') visit(node.children);
    }
  };
  for (const block of blocks) {
    switch (block.type) {
      case 'heading': case 'para': case 'quote': visit(block.children); break;
      case 'details': visit(block.summary); markDeliveries(block.children, files); break;
      case 'list': for (const item of block.items) { visit(item.children); markDeliveries(item.sub, files); } break;
      case 'table': block.head.forEach(visit); block.rows.forEach(row => row.forEach(visit)); break;
    }
  }
}

/** Drawn again only when its props change: unchanged items keep their identity (applyUpdate),
    so a streaming chat redraws only the item that grows. */
export const Markdown = memo(function Markdown({ text, breaks = false }: { text: string; breaks?: boolean }) {
  return <div className={breaks ? 'md is-breaks' : 'md'}><Blocks blocks={markdownToSafe(text, breaks)} /></div>;
});

/** One fresh selection per answer, shared by its prose parts only. */
export function replyMarkdown(text: string, remaining?: Map<string, string>, key?: number) {
  if (!remaining?.size) return <Markdown key={key} text={text} />;
  const blocks = markdownToSafe(text);
  markDeliveries(blocks, remaining);
  return <div key={key} className="md"><Blocks blocks={blocks} /></div>;
}
