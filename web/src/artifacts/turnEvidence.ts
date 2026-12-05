// A walkthrough is session-scoped on disk. Resolve each piece against the loaded transcript;
// an unmatched piece remains session-scoped, including while earlier history is paged out.
import type { ChatItem } from '../../../shared/chat.ts';
import type { MediaArtifact, SessionArtifacts, Walkthrough } from '../../../shared/artifacts.ts';
import { mediaLink, mediaLinkPattern } from '../../../shared/chatMedia.ts';


export const optionKey = (request: string, question: string, label: string) => JSON.stringify([request, question, label]);

export function turnEvidence(data: SessionArtifacts, items: readonly ChatItem[], cwd: string) {
  const turns = new Map<string, string>();
  const mentioned = new Map<string, Set<string>>();
  const inline = new Map<string, Set<string>>();
  const options = new Map<string, MediaArtifact[]>();
  const groups = new Map<string | null, Walkthrough>();
  const paths = new Map<string, MediaArtifact>();
  const previous = new Map<string | null, NonNullable<SessionArtifacts['previousReports']>>();
  const w = data.walkthrough;
  const keyFor = (src: string) => {
    if (/^data:|^https:/i.test(src)) return src;
    try { return decodeURIComponent(new URL(src, 'file://' + cwd.replace(/\/$/, '') + '/').pathname); }
    catch { return src; }
  };
  for (const m of data.media) {
    if (m.from !== 'saved') paths.set(keyFor(m.from), m);
    if (data.dir && (m.file || m.from === 'saved')) paths.set(keyFor(data.dir + '/' + (m.file ?? m.name)), m);
  }
  const questions = items.filter(i => i.kind === 'question');
  let turn = '';
  for (const i of items) {
    if (!turn || (i.kind === 'user' && !/^\[Request interrupted by user/.test(i.text))) turn = i.id;
    turns.set(i.id, turn);
    const prose = i.kind === 'assistant' ? i.text : i.kind === 'question' ? i.questions.filter(q => !q.isSecret)
      .flatMap(q => [q.text, ...q.options.flatMap(o => [o.label, o.description])]).join('\n') : '';
    let slot = 0;
    for (const match of prose.matchAll(mediaLinkPattern)) {
      const link = mediaLink(match[2]!, match[1]!);
      if (!link) continue;
      if (link.src.startsWith('data:')) {
        const kept = data.media.find(m => m.itemId === i.id && m.sourceSlot === slot);
        if (kept) paths.set(link.src, kept);
      }
      slot++;
      const m = paths.get(keyFor(link.src));
      if (!m) continue;
      if (!mentioned.has(m.id)) mentioned.set(m.id, new Set());
      mentioned.get(m.id)!.add(turn);
      if (!inline.has(i.id)) inline.set(i.id, new Set());
      inline.get(i.id)!.add(link.src);
    }
  }
  const group = (key: string | null) => {
    let g = groups.get(key);
    if (!g) {
      g = { title: '', at: w?.at ?? 0, source: 'captured', media: [], checks: [] };
      groups.set(key, g);
    }
    return g;
  };
  const where = (m: MediaArtifact) => {
    if (m.itemId) return turns.get(m.itemId) ?? null;
    const refs = mentioned.get(m.id);
    return refs?.size === 1 ? [...refs][0]! : null;
  };
  const listedTurns = new Set(data.media.filter(m => w?.listedMedia ? w.listedMedia.includes(m.id) : m.listed).map(where));
  const matchingAnswers = new Set(items.filter(i => i.kind === 'assistant' && w?.summary && i.text.trim() === w.summary.trim()).map(i => turns.get(i.id)!));
  const summaryTurn = matchingAnswers.size === 1 ? [...matchingAnswers][0]! : null;
  const docTurn = w?.source === 'captured' ? null : w?.itemId ? turns.get(w.itemId) ?? null : summaryTurn ?? (listedTurns.size === 1 ? [...listedTurns][0]! : null);
  const hasTextThreads = data.comments.some(t => t.anchor.kind === 'text' && t.anchor.where === 'walkthrough');
  if (w && (w.source === 'manifest' || hasTextThreads || w.issues || w.version)) {
    const g = group(docTurn);
    Object.assign(g, { title: w.source === 'manifest' ? w.title : '', source: w.source, version: w.version, issues: w.issues,
      summary: (hasTextThreads || (w.source === 'manifest' && !summaryTurn)) ? w.summary : undefined });
  }
  const choices = questions.flatMap(req => req.questions.filter(q => !q.isSecret).flatMap(q =>
    q.options.map(o => {
      const links = new Set<string>();
      for (const match of (o.label + '\n' + o.description).matchAll(mediaLinkPattern)) {
        const link = mediaLink(match[2]!, match[1]!);
        const kept = link && paths.get(keyFor(link.src));
        if (kept) links.add(kept.id);
      }
      return { id: req.id, label: o.label, links, key: optionKey(req.id, q.id, o.label) };
    })));
  const placements = new Map<string, string | null>();
  const byId = new Map(data.media.map(m => [m.id, m]));
  for (const id of w?.media ?? byId.keys()) {
    const m = byId.get(id);
    if (!m) continue;
    let key = where(m);
    if (!m.itemId && key === null && m.listed && w?.source === 'manifest') key = docTurn;
    const candidates = choices.filter(choice => {
      if (m.option) return choice.key === optionKey(m.option.requestId, m.option.questionId, m.option.label);
      return choice.links.has(id) || (key === turns.get(choice.id) && m.caption === choice.label);
    });
    const option = candidates.length === 1 ? candidates[0] : null;
    const choiceTurn = option ? turns.get(option.id)! : null;
    key ??= choiceTurn;
    placements.set(id, key);
    if (option) options.set(option.key, [...options.get(option.key) ?? [], m]);
    if (!option || choiceTurn !== key) group(key).media.push(id);
  }
  // Keep an answer's own preview when the same file is mentioned again in another turn.
  for (const [id, sources] of inline) for (const src of sources) {
    if (placements.get(paths.get(keyFor(src))!.id) !== turns.get(id)) sources.delete(src);
  }
  const runs = data.checkRuns ?? [];
  for (const c of runs) {
    const g = group(turns.get(c.itemId) ?? null);
    g.checks = g.checks.filter(other => other.label !== c.label);
    g.checks.push(c);
  }
  for (const c of w?.checks ?? []) {
    if (runs.some(r => r.label === c.label && r.status === c.status && r.detail === c.detail)) continue;
    const checkedMedia = data.media.filter(m => m.check === c.label);
    const owners = new Set(checkedMedia.map(m => placements.get(m.id) ?? null));
    const key = owners.size === 1 ? [...owners][0]! : docTurn;
    group(key).checks.push(c);
  }
  for (const report of data.previousReports ?? []) {
    const key = turns.get(report.itemId) ?? null;
    const g = group(key);
    previous.set(key, [...previous.get(key) ?? [], report]);
    for (const c of report.checks) {
      if (!g.checks.some(run => run.label === c.label && run.status === c.status && run.detail === c.detail)) g.checks.push(c);
    }
  }
  if (hasTextThreads && !w?.summary) group(null);
  if (data.comments.some(t => t.anchor.kind === 'media' && !byId.has(t.anchor.media))) group(null);
  const summaryMedia = new Set<string>();
  for (const text of [w?.summary, ...(data.previousReports ?? []).map(r => r.summary)]) {
    for (const match of (text ?? '').matchAll(mediaLinkPattern)) {
      const link = mediaLink(match[2]!, match[1]!);
      if (link && paths.has(keyFor(link.src))) summaryMedia.add(link.src);
    }
  }
  return { groups, previous, turns, inline, options, paths, keyFor, summaryMedia };
}
