// What a finished turn amounts to, shown as a small badge at the top of its answer and on the
// session's card, so a plan or an answer is never read as work done:
//
//   Changed · verified   Changed · unverified   Planned only   Answer only   Blocked
//
// with where the work stands when known (branch, merged to main, released vX, installed vX).
//
// The agent declares it on its answer's first line (the guidance in communicationRules.ts):
//
//   Outcome: Changed · verified · merged to main
//
// and the chat draws the badge in its place. Without that line it is inferred from the turn: no
// file changes is Planned only (a plan, a proposal, a question for the owner) or Answer only.
// "Verified" is never shown without evidence: a check that passed after the turn's last change
// (tests, a typecheck, a build, a screenshot of the app). A turn that claims it without one shows
// Changed · unverified, saying why.
//
// Questions and suggestions are asked for as their own paragraphs ("Question: …", "Suggestion:
// …"). Finished replies can render these as owner-operated chat controls.

export type OutcomeKind = 'verified' | 'unverified' | 'planned' | 'answer' | 'blocked';
export type OutcomeWhere =
  | { at: 'branch'; branch: string }
  | { at: 'main' }
  | { at: 'released'; version: string | null }
  | { at: 'installed'; version: string | null };
export interface Outcome {
  kind: OutcomeKind;
  where?: OutcomeWhere;
  /** True when the agent said it; false when it was inferred from the turn. */
  declared: boolean;
  /** Why the shown outcome differs from what the agent said. */
  note?: string;
}

/** One step of a turn, as the readers see it: a file edit, a shell command (its text), or another
    tool (its name). `ok`: it succeeded, failed, or its result is unknown (null). */
export interface TurnStep { kind: 'edit' | 'command' | 'tool'; text: string; ok: boolean | null }

export const OUTCOME_LABELS: Record<OutcomeKind, string> = {
  verified: 'Changed · verified', unverified: 'Changed · unverified', planned: 'Planned only', answer: 'Answer only', blocked: 'Blocked',
};

export function whereLabel(w: OutcomeWhere): string {
  switch (w.at) {
    case 'branch': return `Branch ${w.branch} · not merged`;
    case 'main': return 'Merged to main';
    case 'released': return w.version ? `Released ${w.version}` : 'Released';
    case 'installed': return w.version ? `Installed ${w.version}` : 'Installed';
  }
}

/** The badge as one line of words, for a title, a screen reader or the card. */
export const outcomeText = (o: Outcome): string => [OUTCOME_LABELS[o.kind], o.where ? whereLabel(o.where) : null].filter(Boolean).join(' · ');

const LINE = /^[ \t]*(?:[*_]{1,2})?outcome(?:[*_]{1,2})?[ \t]*:[ \t]*(?:[*_]{1,2}[ \t]*)?(.+?)[ \t]*$/i;
const VERSION = String.raw`(v?\d+\.\d+\.\d+(?:[-+][\w.]+)?)`;
const BRANCH = String.raw`([\w][\w./-]*[\w])`;

function kindOf(words: string): OutcomeKind | null {
  if (/\bblocked\b/.test(words)) return 'blocked';
  if (/\bplann?(?:ed|ing)?\b|\bproposal\b|\bdesign only\b/.test(words)) return 'planned';
  if (/\banswer(?:ed)?\b|\bno changes?\b|\binformation\b/.test(words)) return 'answer';
  if (/\bchang(?:ed|es?)\b|\bedited\b|\bfixed\b|\bimplemented\b|\bbuilt\b/.test(words)) {
    return /\bunverified\b|\bnot verified\b|\bnot tested\b|\buntested\b/.test(words) ? 'unverified' : /\bverified\b|\btested\b/.test(words) ? 'verified' : 'unverified';
  }
  return null;
}

function whereOf(words: string): OutcomeWhere | undefined {
  let m = new RegExp(String.raw`\binstalled\b(?:\s+(?:as\s+)?${VERSION})?`).exec(words);
  if (m) return { at: 'installed', version: m[1] ?? null };
  m = new RegExp(String.raw`\breleased\b(?:\s+(?:as\s+)?${VERSION})?`).exec(words);
  if (m) return { at: 'released', version: m[1] ?? null };
  if (/\bmerged\b(?!\s*:)(?![^·|;]*\bnot\b)|\b(?:on|pushed to|in) main\b/.test(words) && !/\bnot merged\b|\bunmerged\b/.test(words)) return { at: 'main' };
  m = new RegExp(String.raw`\bbranch\s+\`?${BRANCH}\`?`).exec(words);
  if (m && m[1] !== 'main') return { at: 'branch', branch: m[1]! };
  return undefined;
}

/** The outcome an answer declares on its first non-empty line, and the answer without that line;
    null when it declares none (or the line names no outcome this knows). */
export function declaredOutcome(answer: string): { kind: OutcomeKind; where?: OutcomeWhere; body: string } | null {
  const lines = answer.split('\n');
  const at = lines.findIndex((l) => l.trim() !== '');
  if (at < 0) return null;
  const m = LINE.exec(lines[at]!);
  if (!m) return null;
  const words = m[1]!.replace(/[*_`]/g, '').toLowerCase();
  const kind = kindOf(words);
  if (!kind) return null;
  const where = whereOf(words);
  const body = lines.slice(at + 1).join('\n').replace(/^\s*\n/, '');
  return { kind, ...(where ? { where } : {}), body };
}

/** The answer as the chat draws it under the badge: without its Outcome line. */
export const answerBody = (answer: string): string => declaredOutcome(answer)?.body ?? answer;

/** Commands that write files. */
const WRITES = /\bsed\s+(?:-[a-zA-Z]*\s+)*-i\b|\bperl\s+-[a-zA-Z]*i|\bapply_patch\b|\btee\s+(?!-a\s+\/dev)|\bcat\s*>{1,2}\s*[^\s&|]|\bgit\s+(?:apply|am|cherry-pick|revert|rm|mv)\b|\bnpm\s+version\b/;
/** Commands that land work: they change things without changing what a check saw. */
const LANDS = /\bgit\s+(?:commit|merge|push|rebase|tag)\b|\bgh\s+(?:pr|release)\s+(?:create|merge)\b/;
/** Commands that check work. */
const CHECKS = /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|typecheck|lint|check|build|e2e|test:[\w:-]+)\b|\bnpx\s+(?:vitest|tsc|jest|playwright|eslint)\b|\bvitest\b|\btsc\b|\bpytest\b|\bcargo\s+(?:test|check|clippy|build)\b|\bgo\s+(?:test|vet|build)\b|\bplaywright\s+test\b|\bmake\s+(?:test|check)\b|\bswift\s+test\b|\bxcodebuild\b[^\n]*\btest\b/;
/** Tools whose success is evidence: the app checked and screenshotted. */
const EVIDENCE = /(?:^|__)(?:app_verify|browser_screenshot|browser_walkthrough)$/;

/** What a turn's steps show: whether it changed files, whether a check passed after the last
    change, and where its work went. */
export function turnFacts(steps: readonly TurnStep[]): { changed: boolean; checked: boolean; where?: OutcomeWhere } {
  let lastEdit = -1;
  let landed = false;
  steps.forEach((s, i) => {
    if (s.ok === false) return;
    if (s.kind === 'edit' || (s.kind === 'command' && WRITES.test(s.text))) lastEdit = i;
    else if (s.kind === 'command' && LANDS.test(s.text)) landed = true;
  });
  const changed = lastEdit >= 0 || landed;
  const checked = changed && steps.some((s, i) => i > lastEdit && s.ok === true
    && ((s.kind === 'command' && CHECKS.test(s.text)) || (s.kind === 'tool' && EVIDENCE.test(s.text))));
  let where: OutcomeWhere | undefined;
  const rank = (w: OutcomeWhere) => ['branch', 'main', 'released', 'installed'].indexOf(w.at);
  for (const s of steps) {
    if (s.kind !== 'command' || s.ok !== true) continue;
    const found = commandWhere(s.text);
    if (found && (!where || rank(found) >= rank(where))) where = found;
  }
  return { changed, checked, ...(where ? { where } : {}) };
}

function commandWhere(cmd: string): OutcomeWhere | undefined {
  // The updater detaches and install-app can exit after a declined replacement. Only report an install after verifying the bundle.
  let m = new RegExp(String.raw`\bgh\s+release\s+create\s+${VERSION}`).exec(cmd);
  if (m) return { at: 'released', version: m[1]! };
  if (/\bgit\s+push\b[^\n;&|]*(?:\s|:)(?:refs\/heads\/)?main\b/.test(cmd)) return { at: 'main' };
  m = new RegExp(String.raw`\bgit\s+(?:switch\s+-[cC]|checkout\s+-[bB]|worktree\s+add\b[^\n;&|]*?\s-[bB])\s+${BRANCH}`).exec(cmd)
    ?? new RegExp(String.raw`\bgit\s+push\s+(?:-u\s+|--set-upstream\s+)?origin\s+(?!.*:)${BRANCH}`).exec(cmd);
  if (m && m[1] !== 'main' && m[1] !== 'HEAD') return { at: 'branch', branch: m[1]! };
  return undefined;
}

/** A plan or a proposal in so many words, or a go-ahead asked for. Kept to plain words: a turn
    read as Plan ready counts as needing the owner (shared/attention.ts). */
const PLANS = /\b(?:plan|proposal|propose|proposed|design doc|approve|approval|sign-off|go-ahead|shall i|should i|want me to|would you like me to)\b/i;

/** What a finished turn amounts to: what its answer declares, held to the evidence in its steps,
    else what the steps show. `steps` null: the steps are unknown (a declared outcome only, and
    never "verified"). Null when there is nothing to go on. */
export function turnOutcome(answer: string | null | undefined, steps: readonly TurnStep[] | null): Outcome | null {
  const text = answer ?? '';
  const said = declaredOutcome(text);
  const facts = steps ? turnFacts(steps) : null;
  if (said) {
    const where = said.where ?? (said.kind === 'verified' || said.kind === 'unverified' ? facts?.where : undefined);
    if (said.kind === 'verified' && !facts?.checked) {
      return { kind: 'unverified', ...(where ? { where } : {}), declared: true, note: 'Said verified, but no check passed after the last change in this turn' };
    }
    return { kind: said.kind, ...(where ? { where } : {}), declared: true };
  }
  if (!facts) return null;
  if (facts.changed) return { kind: facts.checked ? 'verified' : 'unverified', ...(facts.where ? { where: facts.where } : {}), declared: false };
  if (text.trim() === '') return null;
  return { kind: PLANS.test(text) ? 'planned' : 'answer', declared: false };
}

export const sameOutcome = (a: Outcome | null | undefined, b: Outcome | null | undefined): boolean =>
  a === b || (!!a && !!b && a.kind === b.kind && a.declared === b.declared && a.note === b.note && JSON.stringify(a.where) === JSON.stringify(b.where));

export type AnswerPart =
  | { kind: 'markdown'; text: string }
  | { kind: 'question'; text: string; options: string[] }
  | { kind: 'suggestion'; text: string };

const ASK_LABEL = '(questions?|suggestions?|suggested|recommendations?)';
const ASK = new RegExp(String.raw`^ {0,3}(?:[-*] +)?(?:(\*\*|__|\*|_)${ASK_LABEL}(?:\1[ \t]*:|:\1)|${ASK_LABEL}[ \t]*:)[ \t]*(.+)$`, 'i');
const OPTION = /^ {0,3}(?:[-*+] |\d+[.)] )(.+)$/;
const FENCE = /^ {0,3}([\x60]{3,}|~{3,})/;

/** Separate labelled paragraphs from Markdown, retaining their position and fenced examples.
    Only an explicit list after a question supplies choices. Free-form questions take typed replies. */
export function answerParts(answer: string): AnswerPart[] {
  const lines = answer.split(/\r?\n/);
  const parts: AnswerPart[] = [];
  let start = 0;
  let fence = '';
  const prose = (end: number) => {
    const text = lines.slice(start, end).join('\n');
    if (text.trim()) parts.push({ kind: 'markdown', text });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = '';
      continue;
    }
    if (mark) { fence = mark; continue; }
    if (i && start !== i && lines[i - 1]!.trim() && !/^ {0,3}[-*] /.test(line)) continue;
    const ask = ASK.exec(line);
    if (!ask) continue;
    prose(i);
    const question = (ask[2] ?? ask[3])!.toLowerCase().startsWith('question');
    let end = i + 1;
    const body = [ask[4]!];
    while (end < lines.length && lines[end]!.trim() && !ASK.test(lines[end]!) && !/^\s*(?:[-*+#>|]|\d+[.)] |[\x60]{3}|~{3})/.test(lines[end]!)) {
      body.push(lines[end++]!);
    }
    const text = body.join('\n').trim();
    if (question) {
      let first = end;
      while (first < lines.length && !lines[first]!.trim()) first++;
      const options: string[] = [];
      let after = first;
      while (after < lines.length && !ASK.test(lines[after]!)) {
        const option = OPTION.exec(lines[after]!);
        if (!option) break;
        options.push(option[1]!.trim());
        after++;
      }
      if (options.length >= 2 && options.length <= 6 && (after === lines.length || !lines[after]!.trim())) end = after;
      else options.length = 0;
      parts.push({ kind: 'question', text, options });
    } else {
      // A top-level suggestion can include supporting paragraphs, lists and fenced code.
      // A labelled list item ends with its item, just as it does in Markdown.
      if (!/^ {0,3}[-*] /.test(line)) {
        let code = '';
        while (end < lines.length) {
          const next = lines[end]!;
          if (!code && (ASK.test(next) || /^ {0,3}#{1,6} /.test(next))) break;
          const mark = FENCE.exec(next)?.[1];
          if (code && mark?.startsWith(code) && next.trim() === mark) code = '';
          else if (!code && mark) code = mark;
          body.push(next); end++;
        }
      }
      parts.push({ kind: 'suggestion', text: body.join('\n').trim() });
    }
    start = end;
    i = end - 1;
  }
  prose(lines.length);
  return parts;
}

export function answerAsks(answer: string): { questions: string[]; suggestions: string[] } {
  const parts = answerParts(answer);
  return {
    questions: parts.filter(p => p.kind === 'question').map(p => p.text),
    suggestions: parts.filter(p => p.kind === 'suggestion').map(p => p.text),
  };
}

/** The first question an answer puts to the owner as its own block ("Question: …", what the chat
    draws with a reply field), on one line; null when it asks none. The card reads the same parser
    as the chat: while the owner has not answered, the session waits on them ("Needs you ·
    question"), whoever opened the chat. Suggestions never count. */
export function openQuestion(answer: string | null | undefined): string | null {
  const asked = answerParts(answerBody(answer ?? '')).find((p) => p.kind === 'question');
  if (!asked) return null;
  const line = asked.text.replace(/\s+/g, ' ').trim();
  return line === '' ? null : line.length > 240 ? `${line.slice(0, 239).trimEnd()}…` : line;
}
