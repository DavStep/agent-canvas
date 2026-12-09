// The questions a session waits on (questionFlow.ts), attached to the top of the composer as their
// own panel with their own answer field, so the message box and its draft stay as they were. A
// question that arrives while the owner is typing stays folded to a one-line notice until pressed.
// The panel asks one question at a time. Its options are rows to pick, and the field takes an answer in the owner's
// own words, with the session's suggested answer as a preview that Tab accepts. Picking an option
// moves on; Back and Skip go between questions; nothing is sent until the last one, then every
// answer goes back together. A secret question is typed into a masked field React never holds:
// its value is read once on sending, then cleared.
import { useMemo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { InspectOption, OptionImages } from '../artifacts/InlineEvidence.tsx';
import { OptionMediaLabel } from './ChatMedia.tsx';
import { Markdown } from './Markdown.tsx';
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
  return {
    flow, editor,
    open: flow && !meta.sent ? flow : null,
    folded: !!flow && (meta.dismissed ?? arrived.current?.typing ?? false),
    fold: () => fold(true),
    unfold: () => fold(false),
  };
}

/** A question's answer as it stands: the picked options and, with Other switched on (or no options
    to pick), the words typed. */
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

export function QuestionComposer({ flow, editor, onAnswer, folded, onFold, onUnfold, autoFocus }: QuestionComposerProps) {
  const total = flow.questions.length;
  const meta = editor.field(FLOW);
  const step = Math.min(Math.max(meta.step ?? 0, 0), total - 1);
  const q = flow.questions[step]!;
  const field = editor.field(q.id);
  const last = step === total - 1;
  const busy = editor.busy.has(FLOW);
  const request = flow.request?.id;
  const secrets = useRef(new Map<string, HTMLInputElement>());
  const [filled, setFilled] = useState<Record<string, boolean>>({});
  const box = useRef<HTMLFormElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const value = q.isSecret ? (filled[q.id] ? 'filled' : '') : answerOf(q, field);
  const typed = !q.isSecret && (q.allowOther || q.options.length === 0);
  const ghost = typed && q.suggestion && !field.text ? q.suggestion : null;
  const recommendations = flow.questions.map(recommendedOf);
  const untouched = flow.questions.every(x => { const f = editor.field(x.id); return !f.confirmed && !f.picked?.length && !f.text; });
  // Questions up to the first one not yet answered can be revisited from the dots.
  const reached = flow.questions.findIndex(x => editor.field(x.id).confirmed === undefined && !(x.isSecret && filled[x.id]));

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
      placeholder={ghost ? '' : q.options.length ? 'Other answer…' : 'Type your answer…'}
      onChange={e => write(e.target.value)} onKeyDown={onFieldKey} />
  </div>;
  const picked = field.picked ?? [];
  const error = editor.errors.get(FLOW);
  const count = total === 1 ? 'A question is waiting' : `${total} questions waiting`;
  return (
    <section className={`cp-ask${folded ? ' is-folded' : ''}`} aria-label={folded ? count : 'Questions'}>
      {folded && <button type="button" className="cp-ask-notice" onClick={onUnfold} aria-label={`${count}: ${flow.questions[0]!.text}. Answer`}>
        <span className="cp-dot" aria-hidden="true" /><span className="cp-ask-count">{count}</span>
        <span className="cp-ask-first">{flow.questions[0]!.header || flow.questions[0]!.text}</span>
        <span className="cp-chip cp-ask-open" aria-hidden="true">Answer</span>
      </button>}
      {/* Folded, the form stays mounted (hidden), so a typed secret is never lost. */}
      <form ref={box} hidden={folded} aria-label={total === 1 ? 'Question' : `Question ${step + 1} of ${total}`} aria-busy={busy || undefined}
        onSubmit={e => { e.preventDefault(); commit(q.isSecret ? (secrets.current.get(q.id)?.value ? 'filled' : '') : value); }}>
        <div className="cp-q-head">
          <p className="cp-status is-needs" data-testid="composer-status"><span className="cp-dot" aria-hidden="true" />
            {total === 1 ? 'Question' : `Question ${step + 1} of ${total}`}{q.header && q.header !== q.text && <span className="cp-q-header"> · {q.header}</span>}
          </p>
          {total > 1 && <ol className="cp-q-steps" aria-label="Questions">{flow.questions.map((x, i) => {
            const confirmed = editor.field(x.id).confirmed;
            const state = i === step ? 'current' : confirmed === SKIPPED ? 'skipped' : confirmed !== undefined || (x.isSecret && filled[x.id]) ? 'answered' : 'open';
            const reachable = !busy && i !== step && (reached < 0 || i <= reached);
            return <li key={x.id}><button type="button" className={`cp-q-step is-${state}`} disabled={!reachable} aria-current={i === step ? 'step' : undefined}
              aria-label={`Question ${i + 1}, ${state}`} onClick={() => go(i)} /></li>;
          })}</ol>}
          <button type="button" className="cp-q-fold" disabled={busy} aria-label="Hide questions" title="Hide questions" onClick={onFold}>
            <svg className="i" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3.5 5.5 7 9l3.5-3.5" /></svg>
          </button>
        </div>
        <fieldset className="cp-q" disabled={busy} key={q.id}>
          <legend className="cp-q-text"><Markdown text={q.text} /></legend>
          {q.options.length > 0 && <div className="cp-q-options" role={q.multiSelect ? 'group' : 'radiogroup'} aria-label="Options" onKeyDown={onOptionsKey}>
            {q.options.map(o => {
              const on = picked.includes(o.label);
              const { name, recommended } = optionLabel(o.label);
              return <div className="cp-q-row" key={o.label}>
                <button type="button" className={`cp-q-option${on ? ' is-on' : ''}`} role={role} aria-checked={on} onClick={() => pick(o.label)}>
                  <i className={q.multiSelect ? 'mark box' : 'mark'} aria-hidden="true" />
                  <OptionMediaLabel.Provider value><span className="b">
                    {request && <OptionImages request={request} question={q.id} label={o.label} />}
                    <span className="l"><Markdown text={name} />{recommended && <em className="cp-q-rec">Recommended</em>}</span>
                    {o.description && <span className="d"><Markdown text={o.description} /></span>}
                  </span></OptionMediaLabel.Provider>
                </button>
                {request && <InspectOption request={request} question={q.id} label={o.label} />}
              </div>;
            })}
            {typed && <div className={`cp-q-row cp-q-tile cp-q-other${field.otherOn ? ' is-on' : ''}`} onClick={e => {
              if (!(e.target as Element).closest('button')) e.currentTarget.querySelector('textarea')?.focus();
            }}>
              <button type="button" className="cp-q-toggle" role={role} aria-checked={!!field.otherOn} aria-label="Other" onClick={toggleOther}>
                <i className={q.multiSelect ? 'mark box' : 'mark'} aria-hidden="true" />
              </button>
              {own}
            </div>}
          </div>}
          {typed && !q.options.length && <div className="cp-q-tile cp-q-open" onClick={e => e.currentTarget.querySelector('textarea')?.focus()}>{own}</div>}
        </fieldset>
        {/* Every secret stays mounted (masked, hidden unless on screen) until the answers are sent. */}
        {flow.questions.filter(x => x.isSecret).map(x => <input key={x.id} type="password" className="cp-q-secret" hidden={x.id !== q.id}
          autoComplete="off" spellCheck={false} aria-label={x.header || x.text} disabled={busy}
          ref={el => { if (el) secrets.current.set(x.id, el); else secrets.current.delete(x.id); }}
          onInput={e => { const full = !!e.currentTarget.value; setFilled(f => ({ ...f, [x.id]: full })); }} onKeyDown={onFieldKey} />)}
        {error && <div className="cp-error" role="alert">Not sent · {error}</div>}
        <div className="cp-bar">
          {step > 0 && <button type="button" className="cp-chip" disabled={busy} onClick={() => go(step - 1)}>Back</button>}
          <button type="button" className="cp-chip" disabled={busy} onClick={() => commit(SKIPPED)}>Skip</button>
          {ghost && <button type="button" className="cp-chip" onClick={useSuggestion}>Use suggestion</button>}
          {total > 1 && untouched && recommendations.every(r => r !== null) && <button type="button" className="cp-chip" disabled={busy}
            onClick={() => void deliver(Object.fromEntries(flow.questions.map((x, i) => [x.id, recommendations[i]!])))}>Use all recommendations</button>}
          <span className="cp-end">
            <button ref={next} type="submit" className={`cp-chip cp-ask-go${value && !busy ? ' is-ready' : ''}`} disabled={!value || busy}>
              {last ? (total === 1 ? 'Send answer' : 'Send answers') : 'Next'}
            </button>
          </span>
        </div>
      </form>
    </section>
  );
}
