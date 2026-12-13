// The questions a session waits on (questionFlow.ts), attached to the top of the composer as their
// own panel with their own answer field, so the message box and its draft stay as they were. A
// question that arrives while the owner is typing stays folded to a one-line notice until pressed.
// The panel asks one question at a time. Its options are rows to pick, and the field takes an answer in the owner's
// own words, with the session's suggested answer as a preview that Tab accepts. Picking an option
// moves on; Back and Skip go between questions; nothing is sent until the last one, then every
// answer goes back together. A secret question is typed into a masked field React never holds:
// its value is read once on sending, then cleared.
import { useMemo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { OptionPreviews } from '../artifacts/InlineEvidence.tsx';
import { OptionMediaLabel } from './ChatMedia.tsx';
import { Markdown } from './Markdown.tsx';
import { MatrixGlyph, Plate } from '../micro/MatrixGlyph.tsx';
import { DotGlyph } from '../micro/DotGlyph.tsx';
import { HatchRule } from '../micro/HatchRule.tsx';
import { optionLabel, recommendedOf } from './QuestionCard.tsx';
import { questionFlow, SKIPPED, type FlowQuestion, type QuestionFlow } from './questionFlow.ts';
import { questionKey, useQuestionDraft, type QuestionDraftEditor } from './questionDraft.ts';
import type { ChatItem } from '../../../shared/chat.ts';

/** The flow's own draft field: the step on screen, sent, set aside. */
export const FLOW = '#';

type Field = ReturnType<QuestionDraftEditor['field']>;

/** The questions a chat is waiting on (null once sent), and whether their panel is folded. They
    arrive folded when the owner was typing a message (`typing`, read once as they arrive), and
    open otherwise; the owner's own fold or unfold then holds. `prose`: the chat can send a
    message, so Question paragraphs can be answered. */
export function useQuestionFlow(sessionId: string, items: ChatItem[], resting: boolean, prose: boolean, typing?: () => boolean) {
  const flow = useMemo(() => questionFlow(items, resting, prose), [items, resting, prose]);
  const editor = useQuestionDraft(flow ? questionKey(sessionId, flow.key) : undefined);
  const arrived = useRef<{ key: string; typing: boolean } | null>(null);
  if (flow && arrived.current?.key !== flow.key) arrived.current = { key: flow.key, typing: typing?.() ?? false };
  const meta = editor.field(FLOW);
  const fold = (dismissed: boolean) => editor.edit(FLOW, { ...editor.field(FLOW), dismissed });
  const folded = !!flow && (meta.dismissed ?? arrived.current?.typing ?? false);
  const current = flow && !folded && !meta.sent ? flow.questions[stepOf(flow, editor)] : null;
  const request = flow?.request?.id ?? current?.itemId;
  return {
    flow, editor, folded,
    active: request && current ? { request, question: current.id } : undefined,
    open: flow && !meta.sent ? flow : null,
    fold: () => fold(true),
    unfold: () => fold(false),
  };
}

/** A question's answer as it stands: the picked options and, with Other switched on (or no options
    to pick), the words typed. */
/** The option the session suggests: marked "(Recommended)" in its label, or named by a Suggestion. */
export function suggestedOf(q: FlowQuestion): string | null {
  return recommendedOf(q) ?? (q.suggested && !q.isSecret ? q.suggested : null);
}

export function answerOf(q: FlowQuestion, field: Field): string {
  const text = q.options.length === 0 || field.otherOn ? (field.text ?? '').trim() : '';
  const picked = field.picked ?? [];
  return q.multiSelect ? [...picked, text].filter(Boolean).join(', ') : text || picked[0] || '';
}

function enterKey(e: KeyboardEvent): boolean {
  return e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229;
}

export interface QuestionComposerProps {
  flow: QuestionFlow;
  editor: QuestionDraftEditor;
  onAnswer(answers: Record<string, string>): Promise<void>;
  /** Folded to a one-line notice; the answers so far, and a typed secret, stay as they are. */
  folded: boolean;
  onFold(): void;
  onUnfold(): void;
  autoFocus?: boolean;
}

function stepOf(flow: QuestionFlow, editor: QuestionDraftEditor) {
  return Math.min(Math.max(editor.field(FLOW).step ?? 0, 0), flow.questions.length - 1);
}

export function QuestionComposer({ flow, editor, onAnswer, folded, onFold, onUnfold, autoFocus }: QuestionComposerProps) {
  const total = flow.questions.length;
  const step = stepOf(flow, editor);
  const q = flow.questions[step]!;
  const field = editor.field(q.id);
  const last = step === total - 1;
  const busy = editor.busy.has(FLOW);
  const request = flow.request?.id ?? q.itemId;
  const secrets = useRef(new Map<string, HTMLInputElement>());
  const [filled, setFilled] = useState<Record<string, boolean>>({});
  const box = useRef<HTMLFormElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const value = q.isSecret ? (filled[q.id] ? 'filled' : '') : answerOf(q, field);
  const typed = !q.isSecret && (q.allowOther || q.options.length === 0);
  // A suggestion that names an option marks that option instead of filling Other's field.
  const ghost = typed && q.suggestion && !q.suggested && !field.text ? q.suggestion : null;
  const recommendations = flow.questions.map(suggestedOf);
  const untouched = flow.questions.every(x => { const f = editor.field(x.id); return !f.confirmed && !f.picked?.length && !f.text; });

  // A new question takes the focus: its field, else its first option.
  // Unfolding by a press also takes the focus there.
  const shownOnce = useRef(false);
  useEffect(() => {
    if (!shownOnce.current) { shownOnce.current = true; if (!autoFocus || folded) return; }
    if (folded) return;
    const target = box.current?.querySelector<HTMLElement>('.cp-field, .cp-q-secret:not([hidden]), .cp-q-option');
    target?.focus({ preventScroll: true });
  }, [step, folded]);

  const go = (to: number) => editor.edit(FLOW, { ...editor.field(FLOW), step: to });

  const deliver = (answers: Record<string, string>) => editor.deliver(FLOW, async () => {
    await onAnswer(answers);
    for (const input of secrets.current.values()) input.value = '';
    editor.edit(FLOW, { ...editor.field(FLOW), sent: true });
  });

  /** Keep this question's answer and move on; the last one sends them all. */
  const commit = (answer: string) => {
    if (busy || !answer) return;
    if (q.isSecret) {
      const input = secrets.current.get(q.id);
      if (answer === SKIPPED && input) { input.value = ''; setFilled(f => ({ ...f, [q.id]: false })); }
      editor.edit(q.id, answer === SKIPPED ? { confirmed: SKIPPED } : {});
    } else editor.edit(q.id, { ...editor.field(q.id), confirmed: answer });
    if (!last) { go(step + 1); return; }
    void deliver(Object.fromEntries(flow.questions.map(x => {
      const confirmed = editor.field(x.id).confirmed;
      if (x.isSecret) return [x.id, confirmed === SKIPPED ? SKIPPED : secrets.current.get(x.id)?.value || SKIPPED];
      return [x.id, confirmed ?? SKIPPED];
    })));
  };

  const pick = (label: string) => {
    if (busy) return;
    if (q.multiSelect) {
      const picked = field.picked ?? [];
      editor.edit(q.id, { ...field, picked: picked.includes(label) ? picked.filter(p => p !== label) : [...picked, label] });
      return;
    }
    editor.edit(q.id, { ...field, picked: [label], otherOn: false });
    if (!last) commit(label);
    else requestAnimationFrame(() => next.current?.focus({ preventScroll: true }));
  };

  /** Other's words: typing switches Other on (and, for one answer, the picked option off). */
  const write = (text: string) => editor.edit(q.id, { ...field, text, otherOn: true, picked: q.multiSelect ? field.picked : [] });
  const toggleOther = () => {
    if (busy) return;
    const on = !field.otherOn;
    editor.edit(q.id, { ...field, otherOn: on, picked: q.multiSelect || !on ? field.picked : [] });
    if (on) requestAnimationFrame(() => box.current?.querySelector<HTMLTextAreaElement>('.cp-field')?.focus());
  };

  const useSuggestion = () => {
    if (!ghost) return;
    write(ghost);
    requestAnimationFrame(() => box.current?.querySelector<HTMLTextAreaElement>('.cp-field')?.focus());
  };

  const onFieldKey = (e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    if (ghost && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'Tab' || e.key === 'ArrowRight')) {
      e.preventDefault(); useSuggestion(); return;
    }
    if (e.key === 'Escape') { e.currentTarget.blur(); return; }
    if (enterKey(e)) { e.preventDefault(); commit(q.isSecret ? (secrets.current.get(q.id)?.value ? 'filled' : '') : value); }
  };

  // Up and Down move between the options, as in a menu.
  const onOptionsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.cp-q-option, .cp-q-toggle')];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    rows[(at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus();
  };

  const role = q.multiSelect ? 'checkbox' : 'radio';
  // The words of an answer: Other's field, or the whole answer when there are no options.
  const own = typed && <div className={`cp-q-write${ghost ? ' cp-preview-field' : ''}`}>
    {ghost && <div className="cp-suggestion" aria-hidden="true" inert><Markdown text={ghost} /></div>}
    <textarea className="cp-field" rows={1} value={field.text ?? ''} aria-label={q.options.length ? 'Other answer' : `Answer to ${q.header || q.text}`}
      aria-description={ghost ? `Suggested answer: ${ghost} — Tab accepts.` : undefined}
      placeholder={ghost ? '' : q.options.length ? 'Something else…' : 'Type your answer…'}
      onChange={e => write(e.target.value)} onKeyDown={onFieldKey} />
  </div>;
  const picked = field.picked ?? [];
  const error = editor.errors.get(FLOW);
  const count = total === 1 ? 'A question is waiting' : `${total} questions waiting`;
  const first = flow.questions[0]!;

  // Off the fields: 1–9 pick an option, Esc folds the panel, as the approval card's keys.
  const onFormKey = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest('textarea, input')) return;
    if (e.key === 'Escape') { e.preventDefault(); onFold(); return; }
    const n = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
    if (n >= 0 && n < q.options.length) { e.preventDefault(); pick(q.options[n]!.label); }
  };

  return (
    <section className={`cp-ask${folded ? ' is-folded' : ''}`} aria-label={folded ? count : 'Questions'}>
      {folded && <button type="button" className="cp-ask-notice" onClick={onUnfold} aria-label={`${count}: ${first.text}. Answer`}>
        <MatrixGlyph state="working" tone="needs" />
        <span className="mlabel cp-ask-state">{count}</span>
        <span className="cp-ask-first">{first.header || first.text}</span>
        <span className="mlabel cp-ask-open">Answer</span>
      </button>}
      {/* Folded, the form stays mounted (hidden), so a typed secret is never lost. */}
      <form ref={box} hidden={folded} aria-label={total === 1 ? 'Question' : `Question ${step + 1} of ${total}`} aria-busy={busy || undefined}
        onKeyDown={onFormKey} onSubmit={e => { e.preventDefault(); commit(q.isSecret ? (secrets.current.get(q.id)?.value ? 'filled' : '') : value); }}>
        <div className="cp-ask-head">
          <MatrixGlyph state="working" tone="needs" />
          <span className="mlabel cp-ask-state" data-testid="composer-status">Waiting for you</span>
          {q.header && q.header !== q.text && <span className="mlabel cp-ask-topic">{q.header}</span>}
          <span className="mindex cp-ask-index" aria-label={total === 1 ? 'Question' : `Question ${step + 1} of ${total}`}>
            Q / {String(step + 1).padStart(2, '0')}{total > 1 && ` · ${String(total).padStart(2, '0')}`}
          </span>
          <button type="button" className="cp-q-fold" disabled={busy} aria-label="Hide questions" title="Hide questions" onClick={onFold}>
            <svg className="i" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3.5 5.5 7 9l3.5-3.5" /></svg>
          </button>
        </div>
        <HatchRule />
        <div className="cp-ask-body">
          <fieldset className="cp-q" disabled={busy} key={q.id}>
            <legend className="cp-q-text"><Markdown text={q.text} /></legend>
            {q.options.length > 0 && <div className="cp-q-options" role={q.multiSelect ? 'group' : 'radiogroup'} aria-label="Options" onKeyDown={onOptionsKey}>
              {q.options.map(o => {
                const on = picked.includes(o.label);
                const { name, recommended } = optionLabel(o.label);
                const suggested = recommended || o.label === q.suggested;
                return <div className="cp-q-row" key={o.label}>
                  <button type="button" className={`cp-q-option${on ? ' is-on' : ''}`} role={role} aria-checked={on} onClick={() => pick(o.label)}>
                    <ChoicePlate on={on} />
                    <OptionMediaLabel.Provider value><span className="b">
                      <span className="l"><Markdown text={name} /></span>
                      {o.description && <span className="d"><Markdown text={o.description} /></span>}
                    </span></OptionMediaLabel.Provider>
                    {suggested && <span className="cp-q-rec">recommended</span>}
                  </button>
                  {request && !folded && !q.isSecret && <OptionPreviews request={request} question={q.id} label={o.label} description={o.description} />}
                </div>;
              })}
              {typed && <div className={`cp-q-row cp-q-other${field.otherOn ? ' is-on' : ''}`} onClick={e => {
                if (!(e.target as Element).closest('button')) e.currentTarget.querySelector('textarea')?.focus();
              }}>
                <button type="button" className="cp-q-toggle" role={role} aria-checked={!!field.otherOn} aria-label="Other" onClick={toggleOther}>
                  <ChoicePlate on={!!field.otherOn} />
                </button>
                {own}
              </div>}
            </div>}
            {typed && !q.options.length && <div className="cp-q-open" onClick={e => e.currentTarget.querySelector('textarea')?.focus()}>{own}</div>}
          </fieldset>
          {/* Every secret stays mounted (masked, hidden unless on screen) until the answers are sent. */}
          {flow.questions.filter(x => x.isSecret).map(x => <input key={x.id} type="password" className="cp-q-secret" hidden={x.id !== q.id}
            autoComplete="off" spellCheck={false} aria-label={x.header || x.text} disabled={busy}
            ref={el => { if (el) secrets.current.set(x.id, el); else secrets.current.delete(x.id); }}
            onInput={e => { const full = !!e.currentTarget.value; setFilled(f => ({ ...f, [x.id]: full })); }} onKeyDown={onFieldKey} />)}
          <div className="t-ask-actions cp-ask-actions">
            <button ref={next} type="submit" className="t-btn allow" disabled={!value || busy}>
              {last ? (total === 1 ? 'Send answer' : 'Send answers') : 'Next'}
            </button>
            {step > 0 && <button type="button" className="t-btn outline" disabled={busy} onClick={() => go(step - 1)}>Back</button>}
            {ghost && <button type="button" className="t-btn outline" onClick={useSuggestion}>Use suggestion</button>}
            {total > 1 && untouched && recommendations.every(r => r !== null) && <button type="button" className="t-btn outline" disabled={busy}
              onClick={() => void deliver(Object.fromEntries(flow.questions.map((x, i) => [x.id, recommendations[i]!])))}>
              <DotGlyph name="check" />Use all recommended</button>}
            <button type="button" className="t-btn ghost" disabled={busy} onClick={() => commit(SKIPPED)}>Skip</button>
          </div>
          {error && <p className="t-ask-error" role="alert">Not sent · {error}</p>}
        </div>
      </form>
    </section>
  );
}

/** A choice's toggle: the 3 × 3 dot plate of the state marks (MatrixGlyph.tsx), every dot faint
    until picked, then lit in drawing order. */
const CHOICE_GRID = { n: 3, pitch: 5, r: 1.75 } as const;
const ALL = [0, 1, 2, 5, 8, 7, 6, 3, 4] as const;
const NONE: readonly number[] = [];
function ChoicePlate({ on }: { on: boolean }) {
  return <Plate grid={CHOICE_GRID} lit={on ? ALL : NONE} variant={`cp-q-plate${on ? ' is-on' : ''}`} />;
}
