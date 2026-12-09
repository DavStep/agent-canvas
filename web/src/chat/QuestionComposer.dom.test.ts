// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Question } from '../../../shared/chat.ts';
import { FLOW, QuestionComposer } from './QuestionComposer.tsx';
import { SKIPPED, type FlowQuestion, type QuestionFlow } from './questionFlow.ts';
import { questionKey, useQuestionDraft } from './questionDraft.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const db: Question = { id: 'db', header: 'Storage', text: 'Where?', multiSelect: false, allowOther: true,
  options: [{ label: 'Postgres (Recommended)', description: '' }, { label: 'SQLite', description: '' }] };
const scope: Question = { id: 'scope', header: 'Scope', text: 'Which zones?', multiSelect: true, allowOther: true,
  options: [{ label: 'All (Recommended)', description: '' }, { label: 'Open', description: '' }] };
const name: FlowQuestion = { id: 'name', header: '', text: 'What name?', multiSelect: false, allowOther: true, options: [], suggestion: 'Atlas' };

let host: HTMLElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;
let n = 0;
afterEach(() => { act(() => root?.unmount()); host?.remove(); host = null; root = null; sessionStorage.clear(); });

function mount(questions: FlowQuestion[], onAnswer: (a: Record<string, string>) => Promise<void> = async () => {}) {
  const sent: Record<string, string>[] = [];
  const onFold = vi.fn();
  const flow: QuestionFlow = { key: 'flow-' + n++, questions };
  function Harness() {
    const editor = useQuestionDraft(questionKey('fixture', flow.key));
    const fold = (dismissed: boolean) => editor.edit(FLOW, { ...editor.field(FLOW), dismissed });
    return createElement(QuestionComposer, { flow, editor, folded: editor.field(FLOW).dismissed ?? false,
      onFold: () => { onFold(); fold(true); }, onUnfold: () => fold(false), onAnswer: async a => { await onAnswer(a); sent.push(a); } });
  }
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root!.render(createElement(Harness)));
  const el = host;
  const button = (label: string) => [...el.querySelectorAll<HTMLButtonElement>('button')]
    .find(b => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().startsWith(label))!;
  const click = async (label: string) => { await act(async () => { button(label).click(); }); };
  const field = () => el.querySelector<HTMLTextAreaElement>('textarea');
  const type = async (text: string) => {
    const input = field()!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const key = async (target: HTMLElement, k: string) => { await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); }); };
  const heading = () => { const f = el.querySelector('form'); const t = el.querySelector('.cp-ask-topic')?.textContent; return f?.getAttribute('aria-label') + (t ? ' · ' + t : ''); };
  return { el, sent, button, click, field, type, key, heading, onFold };
}

describe('QuestionComposer', () => {
  it('asks one question at a time: a pick moves on, and nothing is sent before the last', async () => {
    const c = mount([db, scope, name]);
    expect(c.heading()).toBe('Question 1 of 3 · Storage');
    expect(c.el.textContent).not.toContain('Which zones?');
    await c.click('SQLite');
    expect(c.sent).toEqual([]);
    expect(c.heading()).toBe('Question 2 of 3 · Scope');
    await c.click('Open');
    await c.click('Next');
    expect(c.sent).toEqual([]);
    await c.type('Nova');
    await c.click('Send answers');
    expect(c.sent).toEqual([{ db: 'SQLite', scope: 'Open', name: 'Nova' }]);
  });

  it('on the last question a pick waits for Send', async () => {
    const c = mount([db]);
    expect(c.heading()).toBe('Question · Storage');
    await c.click('SQLite');
    expect(c.sent).toEqual([]);
    await c.click('Send answer');
    expect(c.sent).toEqual([{ db: 'SQLite' }]);
  });

  it('Skip answers that the question was passed over', async () => {
    const c = mount([db, name]);
    await c.click('Skip');
    await c.click('Skip');
    expect(c.sent).toEqual([{ db: SKIPPED, name: SKIPPED }]);
  });

  it('Back keeps the earlier answer, and a new pick replaces it', async () => {
    const c = mount([db, scope]);
    await c.click('Skip');
    await c.click('Back');
    expect(c.heading()).toBe('Question 1 of 2 · Storage');
    await c.click('SQLite');
    await c.click('All');
    await c.type('Pinned');
    await c.click('Send answers');
    expect(c.sent).toEqual([{ db: 'SQLite', scope: 'All (Recommended), Pinned' }]);
  });

  it('typing replaces a single pick; Enter moves on', async () => {
    const c = mount([db, name]);
    await c.type('Redis');
    expect(c.button('Postgres').getAttribute('aria-checked')).toBe('false');
    await c.key(c.field()!, 'Enter');
    expect(c.heading()).toBe('Question 2 of 2');
  });

  it('Other is a toggle of its own: typing switches it on, a pick switches it off, and off its words are not sent', async () => {
    const c = mount([scope]);
    const other = () => c.el.querySelector<HTMLButtonElement>('.cp-q-toggle')!;
    expect(other().getAttribute('aria-checked')).toBe('false');
    await c.type('Pinned');
    expect(other().getAttribute('aria-checked')).toBe('true');
    await c.click('Open');
    await act(async () => { other().click(); });
    expect(other().getAttribute('aria-checked')).toBe('false');
    expect(c.field()!.value).toBe('Pinned');
    await c.click('Send answer');
    expect(c.sent).toEqual([{ scope: 'Open' }]);
  });

  it('for one answer, a pick switches Other off and typing switches the pick off', async () => {
    const c = mount([db]);
    await c.type('Redis');
    await c.click('SQLite');
    expect(c.el.querySelector('.cp-q-toggle')!.getAttribute('aria-checked')).toBe('false');
    await c.click('Send answer');
    expect(c.sent).toEqual([{ db: 'SQLite' }]);
  });

  it('picks with the number keys and folds with Esc, away from the fields', async () => {
    const c = mount([db, scope]);
    const form = c.el.querySelector('form')!;
    await c.key(form, '2');
    expect(c.heading()).toBe('Question 2 of 2 · Scope');
    await c.key(c.field()!, '1');
    expect(c.button('All').getAttribute('aria-checked')).toBe('false');
    await c.key(form, 'Escape');
    expect(c.onFold).toHaveBeenCalledOnce();
    await c.click('Back');
    expect(c.button('SQLite').getAttribute('aria-checked')).toBe('true');
    expect(c.el.querySelector('.cp-q-option.is-on .mx .on')).not.toBeNull();
  });

  it('marks the option the session suggests, whether its label says so or a Suggestion names it', () => {
    expect(mount([db]).button('Postgres').textContent).toContain('recommended');
    const size: FlowQuestion = { id: 'size', header: '', text: 'Which size?', multiSelect: false, allowOther: true, suggestion: 'Go with Large.', suggested: 'Large',
      options: [{ label: 'Small', description: '' }, { label: 'Large', description: '' }] };
    const c = mount([size]);
    expect(c.button('Large').textContent).toContain('recommended');
    expect(c.button('Small').textContent).not.toContain('recommended');
    expect(c.el.querySelector('.cp-suggestion')).toBeNull();
  });

  it("shows the session's suggested answer in the field; Tab takes it", async () => {
    const c = mount([name]);
    expect(c.el.querySelector('.cp-suggestion')?.textContent).toBe('Atlas');
    expect(c.button('Send answer').disabled).toBe(true);
    await c.key(c.field()!, 'Tab');
    expect(c.field()!.value).toBe('Atlas');
    await c.click('Send answer');
    expect(c.sent).toEqual([{ name: 'Atlas' }]);
  });

  it('answers every recommendation in one press while untouched', async () => {
    const c = mount([db, scope]);
    await c.click('Use all recommended');
    expect(c.sent).toEqual([{ db: 'Postgres (Recommended)', scope: 'All (Recommended)' }]);
    expect(mount([db, name]).el.textContent).not.toContain('Use all recommended');
  });

  it('folds to a one-line notice and opens again where it was', async () => {
    const c = mount([db, name]);
    await c.click('SQLite');
    await c.type('Nova');
    await c.click('Hide questions');
    expect(c.onFold).toHaveBeenCalledOnce();
    expect(c.el.querySelector('form')!.hidden).toBe(true);
    expect(c.el.querySelector('.cp-ask-notice')?.textContent).toContain('2 questions waiting');
    await c.click('2 questions waiting');
    expect(c.el.querySelector('form')!.hidden).toBe(false);
    expect(c.heading()).toBe('Question 2 of 2');
    expect(c.field()!.value).toBe('Nova');
  });

  it('keeps a password only in its field, retries a failed send, and sends once', async () => {
    let fail = true;
    const token: FlowQuestion = { id: 'token', header: 'Token', text: 'Paste the token', options: [], multiSelect: false, allowOther: true, isSecret: true };
    const c = mount([token, name], async () => { if (fail) { fail = false; throw new Error('Offline'); } });
    const secret = c.el.querySelector<HTMLInputElement>('input[type=password]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(secret, 'fixture password');
      secret.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await c.click('Next');
    expect(secret.hidden).toBe(true);
    expect(JSON.stringify(sessionStorage)).not.toContain('fixture password');
    await c.type('Nova');
    await c.click('Send answers');
    expect(c.el.querySelector('[role=alert]')?.textContent).toBe('Not sent · Offline');
    await act(async () => { const send = c.button('Send answers'); send.click(); send.click(); });
    expect(c.sent).toEqual([{ token: 'fixture password', name: 'Nova' }]);
    expect(secret.value).toBe('');
    expect(JSON.stringify(sessionStorage)).not.toContain('fixture password');
  });
});
