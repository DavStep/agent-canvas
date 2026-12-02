import { describe, expect, it } from 'vitest';
import type { SessionView } from '../../../shared/types.ts';
import { sebasContext, sebasLink } from './sebas.ts';

describe('Open Sebas handoff', () => {
  it('keeps only a private ChatGPT Dot location, with an optional message anchor', () => {
    expect(sebasLink(' https://chatgpt.com/dots/?id=test~dot&message_id=msg_1&unrelated=ignore#remove '))
      .toBe('https://chatgpt.com/dots?id=test%7Edot&message_id=msg_1');
    for (const link of [
      'http://chatgpt.com/dots?id=test', 'https://chatgpt.com.example.org/dots?id=test',
      'https://docs@chatgpt.com/dots?id=test', 'https://chatgpt.com/share/test',
      'https://chatgpt.com/dots', 'https://chatgpt.com/dots?id=test&id=other',
      'https://chatgpt.com/dots?id=has%20spaces',
    ]) expect(sebasLink(link), link).toBeNull();
  });

  it('exports only selected metadata; never includes prompts, replies, local paths, or session ids', () => {
    const session = {
      id: 'private-session-id', name: 'Stuck build', provider: 'codex', state: 'needs_you',
      need: 'interrupted', branch: 'main', folder: '/Users/private/project',
      cwd: '/Users/private/project', model: 'Astra', effort: 'high',
      lastPrompt: 'private prompt', lastAnswer: 'private reply',
    } as SessionView;
    const other = { ...session, id: 'other', name: 'Do not copy' };
    expect(sebasContext([session, other], new Set())).toBe('');
    expect(sebasContext([session, other], new Set([session.id]))).toBe(
      '- Stuck build [codex] · needs you (interrupted) · Project: project · Branch: main · Model: Astra · Thinking: high',
    );
  });
});
