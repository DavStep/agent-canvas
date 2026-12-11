// A brief one of the app's agents delegated (the project orchestrator to a worker, the canvas agent
// to an orchestrator or a session). It travels as an ordinary prompt with one hidden first line, an
// HTML comment naming the sender and, when known, the task's title:
//
//   <!-- agent-canvas:brief {"from":"orchestrator","title":"Fix zoning"} -->
//
// so the chat can show it compact (who sent it, the ask, a short summary) from the provider's own
// transcript, also after a relaunch. Everything that shows a prompt as a line (promptLine) leaves
// the comment out. The worker reads the brief as it is; the comment says nothing it must act on.
//
// The summary is the brief's first paragraph when it starts with "Summary:" (what the agents are
// told to write, and what a `summary` tool argument becomes), else its first paragraph.

/** 'switch': an orchestrator's own conversation, carried to another subscription (Switch subscription). */
export type BriefFrom = 'orchestrator' | 'agent' | 'switch';
export interface BriefMark { from: BriefFrom; title?: string }

const OPEN = '<!-- agent-canvas:brief ';
const CLOSE = ' -->';
const MARK = /^<!-- agent-canvas:brief (\{[^\n]*?\}) -->\n?/;
const TITLE_MAX = 160;

/** The brief with its sender noted first; a brief already noted keeps its first note. */
export function markBrief(text: string, mark: BriefMark): string {
  if (MARK.test(text)) return text;
  const title = mark.title?.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
  // Angle brackets and dashes are escaped, so the note can never close its comment early.
  const json = JSON.stringify({ from: mark.from, ...(title ? { title } : {}) }).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/-/g, '\\u002d');
  return `${OPEN}${json}${CLOSE}\n${text}`;
}

/** The sender's note, if the text has one, and the brief without it. */
export function readBrief(text: string): { mark: BriefMark | null; body: string } {
  const m = MARK.exec(text);
  const body = text.slice(m?.[0].length ?? 0).replace(/^<!-- canvas-result [a-zA-Z0-9-]+ -->\n?/, '');
  if (!m) return { mark: null, body };
  try {
    const v = JSON.parse(m[1]!) as { from?: unknown; title?: unknown };
    if (v.from !== 'orchestrator' && v.from !== 'agent' && v.from !== 'switch') return { mark: null, body };
    return { mark: { from: v.from, ...(typeof v.title === 'string' && v.title.trim() ? { title: v.title.slice(0, TITLE_MAX) } : {}) }, body };
  } catch {
    return { mark: null, body };
  }
}

/** The text as a person reads it: without the sender's note. */
export const stripBrief = (text: string): string => readBrief(text).body;

const SUMMARY = /^\s*(?:\*\*|__)?summary(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*/i;

/** The prompt with the sender's summary as its first paragraph ("Summary: …"), unless it already
    opens with one. Without a summary it is unchanged. */
export function withSummary(prompt: string, summary: string | undefined): string {
  const s = summary?.replace(/\s+/g, ' ').trim();
  if (!s || SUMMARY.test(prompt)) return prompt;
  return `Summary: ${s}\n\n${prompt}`;
}

/** Inline Markdown made plain, for a one-line ask. */
const plain = (s: string) => s.replace(/`([^`]*)`/g, '$1').replace(/(\*\*|__)(.*?)\1/g, '$2').replace(/(^|\W)[*_]([^*_\n]+)[*_](?=\W|$)/g, '$1$2')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();

/** How a delegated brief reads at a glance: the ask (its title, else its first heading; '' when
    it has neither), a summary of a few lines (its "Summary:" paragraph, else its first paragraph of
    prose, in Markdown), and whether the full brief holds more than that. */
export function briefDigest(body: string, mark: BriefMark | null): { ask: string; summary: string; more: boolean } {
  const paras = body.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const isHeading = (p: string) => /^#{1,6}\s/.test(p) && !p.includes('\n');
  const headingAt = mark?.title?.trim() ? -1 : paras.findIndex(isHeading);
  let summaryAt = paras.findIndex((p) => SUMMARY.test(p));
  if (summaryAt < 0) summaryAt = paras.findIndex((p) => !isHeading(p) && !/^(```|~~~|\||[-*+] |\d+[.)] |>)/.test(p));
  const summary = summaryAt >= 0 ? paras[summaryAt]!.replace(SUMMARY, '').trim() : '';
  let ask = mark?.title?.trim() || (headingAt >= 0 ? plain(paras[headingAt]!.replace(/^#{1,6}\s+/, '')) : '');
  if (ask.length > 140) ask = `${ask.slice(0, 139).trimEnd()}…`;
  const shown = (summaryAt >= 0 ? 1 : 0) + (headingAt >= 0 && headingAt !== summaryAt ? 1 : 0);
  return { ask, summary, more: paras.length > shown || summary.length > 320 };
}
