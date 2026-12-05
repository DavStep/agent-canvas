// A question from the session (Claude's AskUserQuestion, Codex's requestUserInput). A secret
// question is typed into a masked field that React never holds: its value is read once on
// sending, then cleared, and the thread shows "Hidden" in its place.
import { InspectOption, OptionImages } from '../artifacts/InlineEvidence.tsx';
import { Fragment, memo, useRef, useState } from 'react';
import { OptionMediaLabel } from './ChatMedia.tsx';
import { Markdown } from './Markdown.tsx';
import { questionKey, useQuestionDraft } from './questionDraft.ts';
import type { ChatItem, Question } from '../../../shared/chat.ts';

export type QuestionItem = Extract<ChatItem, { kind: 'question' }>;

const RECOMMENDED = /\s*[([]\s*recommended\s*[)\]]/i;

/** An option's label as shown, and whether the session marked it "(Recommended)" (both Claude
    and Codex mark their pick that way, in the label). The answer sent back keeps the full label. */
export function optionLabel(label: string): { name: string; recommended: boolean } {
  const recommended = RECOMMENDED.test(label);
  return { name: recommended ? label.replace(RECOMMENDED, '').trim() || label : label, recommended };
}

/** The option a question recommends, when it marks one. */
export function recommendedOf(q: Question): string | null {
  return q.isSecret ? null : q.options.find((o) => optionLabel(o.label).recommended)?.label ?? null;
}

/** What a skipped question answers with (the Claude app's wording), so the session knows it was
    passed over rather than left blank. */
export const SKIPPED = '[No preference]';

/** How an answer appears in the thread: a secret one never does. */
export function shownAnswer(q: Question, answer: string | undefined): string {
  if (q.isSecret) return 'Hidden';
  if (answer === SKIPPED) return 'Skipped';
  return answer === undefined || answer === '' ? 'No answer' : answer.replace(new RegExp(RECOMMENDED, 'gi'), '');
}

const wasAnswered = (answer: string | undefined): boolean => answer !== undefined && answer !== '' && answer !== SKIPPED;

export interface QuestionCardProps {
  item: QuestionItem;
  sessionId?: string;
  onAnswer(answers: Record<string, string>): Promise<void>;
}

export const QuestionCard = memo(function QuestionCard({ item, sessionId, onAnswer }: QuestionCardProps) {
  const source = item.replyAsMessage ? item.id : JSON.stringify([item.id, item.at]);
  const editor = useQuestionDraft(sessionId && questionKey(sessionId, source), item.status !== 'pending');
  const secrets = useRef(new Map<string, HTMLInputElement>());
  const [filled, setFilled] = useState<Record<string, boolean>>({});
  // A staged password stays in its mounted, masked input until the complete request succeeds.
  const [secretReady, setSecretReady] = useState<Record<string, boolean>>({});
  const pending = item.status === 'pending';
  const batch = !item.replyAsMessage;
  const staged = (q: Question) => editor.field(q.id).confirmed !== undefined || (q.isSecret && secretReady[q.id] === true);
  const accepted = (q: Question) => Object.hasOwn(item.answers ?? {}, q.id) || editor.field(q.id).sent;
  const send = (q: Question, value: string) => {
    if (!pending || !value || accepted(q) || editor.busy.has(q.id) || (batch && editor.busy.size)) return;
    if (batch && item.questions.some(other => other.id !== q.id && !staged(other))) {
      if (q.isSecret && value !== SKIPPED) setSecretReady(all => ({ ...all, [q.id]: true }));
      else editor.edit(q.id, { ...editor.field(q.id), confirmed: value });
      return;
    }
    const answers: Record<string, string> = batch ? Object.fromEntries(item.questions.map(other => [
      other.id, other.id === q.id ? value : editor.field(other.id).confirmed ?? secrets.current.get(other.id)?.value ?? '',
    ])) : { [q.id]: value };
    void deliver(q.id, answers);
  };
  const deliver = (id: string, answers: Record<string, string>) => editor.deliver(id, async () => {
    await onAnswer(answers);
    for (const key of Object.keys(answers)) {
      const input = secrets.current.get(key);
      if (input) input.value = '';
      editor.edit(key, { sent: true });
    }
  });
  const untouched = item.questions.every(q => !accepted(q) && !staged(q) && !editor.field(q.id).picked?.length && !editor.field(q.id).otherOn);
  const recommendations = item.questions.map(recommendedOf);
  function acceptRecommendations() {
    if (editor.busy.size || item.questions.some(accepted)) return;
    const answers = Object.fromEntries(item.questions.map((q, i) => [q.id, recommendations[i]!]));
    void deliver(item.questions[0]!.id, answers);
  }
  return <div className={`t-question is-${item.status}`} role="group" aria-label="Question">
    {!pending && item.questions.length > 1 && item.status === 'answered' &&
      <div className="t-q-tally">{item.questions.filter(q => wasAnswered(item.answers?.[q.id])).length}/{item.questions.length} answered</div>}
    {item.questions.map(q => {
      const field = editor.field(q.id);
      const picked = field.picked ?? [];
      const other = field.text ?? '';
      const value = [...picked, ...(field.otherOn && other.trim() ? [other.trim()] : [])].join(', ');
      const done = !pending || accepted(q) || staged(q);
      const busy = batch ? editor.busy.size > 0 : editor.busy.has(q.id);
      const recommended = recommendedOf(q);
      const role = q.multiSelect ? 'checkbox' : 'radio';
      const disabled = done || busy;
      const Row = pending ? 'form' : 'div';
      return <Row aria-label={done ? undefined : item.questions.length === 1 ? 'Question' : q.header || q.text} key={q.id} onSubmit={e => {
        e.preventDefault();
        send(q, q.isSecret ? secrets.current.get(q.id)?.value ?? '' : value);
      }}>
        <fieldset className="t-q" disabled={disabled}>
          {q.header && q.header !== q.text && <legend className="t-q-head">{q.header}</legend>}
          <div className="t-q-text"><Markdown text={q.text} /></div>
          {q.isSecret && pending ? <input type="password" className="t-q-input" hidden={done} autoComplete="off" spellCheck={false}
            aria-label={q.header || q.text} ref={el => { if (el) secrets.current.set(q.id, el); else secrets.current.delete(q.id); }}
            onInput={e => { const full = !!e.currentTarget.value; setFilled(f => ({ ...f, [q.id]: full })); }} />
          : !done && <>
            {q.options.length > 0 && <div className="t-q-options" role={q.multiSelect ? 'group' : 'radiogroup'}>
              {q.options.map(o => {
                const on = picked.includes(o.label);
                const { name, recommended } = optionLabel(o.label);
                return <Fragment key={o.label}><button type="button" className={`t-q-option${on ? ' is-on' : ''}`} role={role} aria-checked={on}
                  onClick={() => editor.edit(q.id, { ...field, otherOn: q.multiSelect && field.otherOn,
                    picked: q.multiSelect ? on ? picked.filter(p => p !== o.label) : [...picked, o.label] : [o.label] })}>
                  <i className={q.multiSelect ? 'mark box' : 'mark'} aria-hidden="true" />
                  <OptionMediaLabel.Provider value><div className="b"><OptionImages request={item.id} question={q.id} label={o.label} /><div className="l"><Markdown text={name} />{recommended && <em className="t-q-rec">Recommended</em>}</div>
                    {o.description && <div className="d"><Markdown text={o.description} /></div>}</div></OptionMediaLabel.Provider>
                </button><InspectOption request={item.id} question={q.id} label={o.label} /></Fragment>;
              })}
              {q.allowOther && <button type="button" className={`t-q-option${field.otherOn ? ' is-on' : ''}`} role={role}
                aria-checked={!!field.otherOn} onClick={() => editor.edit(q.id, { ...field, picked: q.multiSelect ? picked : [], otherOn: !field.otherOn })}>
                <i className={q.multiSelect ? 'mark box' : 'mark'} aria-hidden="true" />Other
              </button>}
            </div>}
            {(!q.options.length || field.otherOn) && <input className="t-q-input" type="text" aria-label={q.header || q.text}
              placeholder="Your answer" value={other} onChange={e => editor.edit(q.id, { ...field, otherOn: true, text: e.target.value })} />}
          </>}
        </fieldset>
        {done && !q.isSecret && q.options.length > 0 && <ul className="t-q-choices">{q.options.map(o =>
          <li key={o.label}><OptionImages request={item.id} question={q.id} label={o.label} />
            <OptionMediaLabel.Provider value><Markdown text={[optionLabel(o.label).name, o.description].filter(Boolean).join(' — ')} /></OptionMediaLabel.Provider>
            <InspectOption request={item.id} question={q.id} label={o.label} /></li>)}</ul>}
        {done ? <div className="t-q-answer">{pending && !accepted(q) && <button type="button" className="t-btn ghost" disabled={busy}
          onClick={() => { setSecretReady(all => ({ ...all, [q.id]: false })); editor.edit(q.id, { ...field, confirmed: undefined }); }}>Edit answer</button>}<Markdown text={item.status === 'expired' ? 'Expired' : item.replyAsMessage ? 'Answered'
          : shownAnswer(q, item.answers?.[q.id] ?? field.confirmed ?? (field.sent ? 'Answered' : undefined))} /></div>
        : <div className="t-ask-actions">
          {recommended && !value && <button type="button" className="t-btn t-q-primary" disabled={busy}
            onClick={() => send(q, recommended)}><span>Use {optionLabel(recommended).name}</span></button>}
          <button type="submit" className="t-btn t-q-primary" disabled={busy || (q.isSecret ? !filled[q.id] : !value)}>Answer</button>
          <button type="button" className="t-btn ghost" disabled={busy} onClick={() => send(q, SKIPPED)}>Skip</button>
          {editor.errors.has(q.id) && <span className="t-ask-error" role="alert">{editor.errors.get(q.id)}</span>}
        </div>}
      </Row>;
    })}
    {pending && item.replyAsMessage && <p className="t-ask-note">Codex can keep working while you decide.</p>}
    {pending && batch && untouched && item.questions.length > 1 && recommendations.every(p => p !== null) &&
      <button type="button" className="t-btn outline" disabled={editor.busy.size > 0} onClick={acceptRecommendations}>Use {item.questions.length === 2 ? 'both' : 'all ' + item.questions.length} recommendations</button>}
  </div>;
});
