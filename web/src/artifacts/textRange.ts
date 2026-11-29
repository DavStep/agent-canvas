// A document's text as comments quote it, and back again: the words of a rendered plan with its
// blocks kept apart, where a selection sits in them, and the DOM range of a quote (for the
// highlight under an open thread). Whitespace is collapsed the way shared/artifacts.ts findQuote
// collapses it, so an offset there is an offset here.
import { MAX_QUOTE, type CommentAnchor } from '../../../shared/artifacts.ts';

const BLOCK = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE', 'TR', 'TD', 'TH', 'DIV', 'UL', 'OL', 'TABLE', 'HR', 'BR', 'SECTION']);

interface Char { ch: string; node: Text | null; offset: number }

/** Every character under `root`, in order, with a line break wherever a block starts or ends. */
function* chars(root: Node): Generator<Char> {
  if (root.nodeType === Node.TEXT_NODE) {
    const text = (root as Text).data;
    for (let i = 0; i < text.length; i++) yield { ch: text[i]!, node: root as Text, offset: i };
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  const block = root.nodeType === Node.ELEMENT_NODE && BLOCK.has((root as Element).tagName);
  if (block) yield { ch: '\n', node: null, offset: 0 };
  for (const child of root.childNodes) yield* chars(child);
  if (block) yield { ch: '\n', node: null, offset: 0 };
}

/** The text of `roots` with blocks on their own lines (not yet collapsed). */
export function textOf(roots: readonly Node[]): string {
  let out = '';
  for (const root of roots) { out += '\n'; for (const c of chars(root)) out += c.ch; }
  return out;
}

const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** The DOM range of `length` characters at `start` of the collapsed text of `roots`, or null. */
export function rangeAt(roots: readonly Node[], start: number, length: number): Range | null {
  if (length <= 0 || start < 0) return null;
  let at = 0;
  let begun = false;
  let gap = false;
  let from: { node: Text; offset: number } | null = null;
  let to: { node: Text; offset: number } | null = null;
  outer: for (const root of roots) {
    gap = true;
    for (const c of chars(root)) {
      if (/\s/.test(c.ch)) { gap = true; continue; }
      if (gap && begun) at++;
      gap = false;
      begun = true;
      if (c.node) {
        if (at === start) from = { node: c.node, offset: c.offset };
        if (from && at === start + length - 1) { to = { node: c.node, offset: c.offset + 1 }; break outer; }
      }
      at++;
    }
  }
  if (!from || !to) return null;
  const range = document.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
}

/** The anchor for a selection inside `roots`: its words, and up to 40 characters either side of
    where it actually is (so the same phrase elsewhere is not mistaken for it). */
export function anchorOfSelection(where: 'plan' | 'walkthrough', roots: readonly Element[], range: Range): Extract<CommentAnchor, { kind: 'text' }> | null {
  const first = roots[0];
  if (!first || range.collapsed || !roots.some((r) => r.contains(range.startContainer)) || !roots.some((r) => r.contains(range.endContainer))) return null;
  const quote = collapse(textOf([range.cloneContents()])).slice(0, MAX_QUOTE);
  if (quote === '') return null;
  const hay = collapse(textOf(roots));
  // Where the selection starts: the collapsed length of everything before it.
  const lead = document.createRange();
  lead.setStart(first, 0);
  lead.setEnd(range.startContainer, range.startOffset);
  const head = quote.slice(0, 24);
  const guess = collapse(`${textOf([lead.cloneContents()])} `).length;
  // The block breaks of a cut-out fragment are not exactly the document's: settle on the match nearest the guess.
  let at = -1;
  for (let i = hay.indexOf(head); i !== -1; i = hay.indexOf(head, i + 1)) if (at === -1 || Math.abs(i - guess) < Math.abs(at - guess)) at = i;
  if (at === -1 || hay.slice(at, at + quote.length) !== quote) return { kind: 'text', where, quote };
  const before = hay.slice(Math.max(0, at - 40), at).trim();
  const after = hay.slice(at + quote.length, at + quote.length + 40).trim();
  return { kind: 'text', where, quote, ...(before ? { before } : {}), ...(after ? { after } : {}) };
}

export { collapse as collapseText };
