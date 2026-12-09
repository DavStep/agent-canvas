import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChatItem, Question } from '../../../shared/chat.ts';
import { optionLabel, QuestionCard, recommendedOf, shownAnswer, SKIPPED } from './QuestionCard.tsx';

type QuestionItem = Extract<ChatItem, { kind: 'question' }>;
const secret: Question = { id: 'token', header: 'Token', text: 'Paste the deploy token', options: [], multiSelect: false, allowOther: true, isSecret: true };
const plain: Question = { id: 'env', header: 'Env', text: 'Which environment?', options: [{ label: 'staging', description: '' }, { label: 'production', description: '' }], multiSelect: false, allowOther: false };
const item = (patch: Partial<QuestionItem> = {}): QuestionItem => ({
  kind: 'question', id: 'q1', at: 0, questions: [plain, secret], status: 'pending', answers: null, ...patch,
});
const render = (q: QuestionItem) => renderToStaticMarkup(createElement(QuestionCard, { item: q }));

describe('QuestionCard, the thread record', () => {
  it('while waiting is one quiet line pointing at the composer, with nothing to answer in it', () => {
    const out = render(item());
    expect(out).toContain('2 questions');
    expect(out).toContain('Answer below');
    expect(out).not.toContain('<input');
    expect(out).not.toContain('<button');
    expect(out).not.toContain('Which environment?');
    expect(render(item({ questions: [plain] }))).toContain('>Env<');
  });

  it('never shows a secret answer, even if one comes back', () => {
    const out = render(item({ status: 'answered', answers: { env: 'staging', token: 'hunter2-secret' } }));
    expect(out).not.toContain('hunter2');
    expect(out).toContain('staging');
    expect(shownAnswer(secret, 'hunter2-secret')).toBe('Hidden');
    expect(shownAnswer(plain, 'staging')).toBe('staging');
  });

  it("reads the session's recommended option from its label", () => {
    const db: Question = { ...plain, id: 'db', options: [{ label: 'Postgres (Recommended)', description: 'Already in the stack' }, { label: 'SQLite', description: '' }] };
    expect(optionLabel('Postgres (Recommended)')).toEqual({ name: 'Postgres', recommended: true });
    expect(optionLabel('SQLite')).toEqual({ name: 'SQLite', recommended: false });
    expect(recommendedOf(db)).toBe('Postgres (Recommended)');
    expect(recommendedOf(plain)).toBeNull();
    expect(shownAnswer(db, 'Postgres (Recommended)')).toBe('Postgres');
  });

  it('sums up an answered request, a skipped question reading Skipped', () => {
    const out = render(item({ questions: [plain, { ...plain, id: 'region', header: 'Region' }], status: 'answered', answers: { env: 'staging', region: SKIPPED } }));
    expect(out).toContain('1/2 answered');
    expect(out).toContain('Skipped');
    expect(out).not.toContain(SKIPPED);
    expect(render(item({ questions: [plain], status: 'answered', answers: { env: 'staging' } }))).not.toContain('answered<');
  });

  it('shows an expired question without a way to answer', () => {
    const out = render(item({ status: 'expired' }));
    expect(out).toContain('Expired');
    expect(out).not.toContain('<input');
    expect(out).not.toContain('<button');
  });
});
