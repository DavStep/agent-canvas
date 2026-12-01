import { describe, expect, it } from 'vitest';
import { session } from '../testSession.ts';
import { matrixStateOf } from './status.ts';

describe('matrixStateOf', () => {
  it('gives a waiting session the amber plate and a finished one what it finished with', () => {
    expect(matrixStateOf(session({ id: 'a', state: 'working' }))).toBe('working');
    expect(matrixStateOf(session({ id: 'a', state: 'idle' }))).toBe('idle');
    expect(matrixStateOf(session({ id: 'a', state: 'needs_you', need: 'permission' }))).toBe('needs');
    expect(matrixStateOf(session({ id: 'a', state: 'needs_you', need: 'question' }))).toBe('needs');
    expect(matrixStateOf(session({ id: 'a', state: 'needs_you', need: 'terminal' }))).toBe('needs');
    expect(matrixStateOf(session({ id: 'a', state: 'needs_you', need: 'reply', lastPrompt: 'Tidy the zones', lastAnswer: 'Tidied the four zones.' }))).toBe('done');
    expect(matrixStateOf(session({ id: 'a', state: 'needs_you', need: 'reply', lastAnswer: 'Here it is.', look: [{ kind: 'image' }] }))).toBe('look');
    expect(matrixStateOf(session({ id: 'a', state: 'needs_you', need: 'reply', lastPrompt: 'Tidy the zones', lastAnswer: 'Tidied. Should I also remove the empty ones?' }))).toBe('needs');
  });
  it('says answered for a reply to a question that changed nothing, and interrupted above all', () => {
    expect(matrixStateOf(session({ id: 'a', state: 'needs_you', need: 'reply', lastPrompt: 'Which sessions failed today?', lastAnswer: 'Two: the deploy and the backup.' }))).toBe('answered');
    expect(matrixStateOf(session({ id: 'a', state: 'needs_you', need: 'interrupted', interruption: { kind: 'process', at: 1 } as never }))).toBe('interrupted');
  });
});
