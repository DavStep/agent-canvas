import { expect, it, vi } from 'vitest';
import { allowedProfiles, restrictOptions } from '../../shared/modelPolicy.ts';
import type { Provider } from '../../shared/chat.ts';
import { projectChoices } from './projectChoices.ts';

const source = {
  options: async (p: Provider) => restrictOptions(p, { models: [], model: null, effort: null, modes: [], mode: 'auto' }, allowedProfiles(p)),
  workerReason: async () => null,
  connectionReason: async () => null,
  saved: [{ id: 'primary', folder: '/project', connection: 'codex-login' as const },
    { id: 'second', folder: '/project', connection: 'claude-login' as const, profile: 'claude-opus-5-5|high' }],
  profile: () => 'gpt-6.2-astra|high',
};

it('shows enabled pairs across providers and keeps saved conversations accessible through a failed connection', async () => {
  const lost = 'Claude login expired.';
  const choices = await projectChoices('coordinator', { ...source, hidden: ['codex-api', 'claude-api'],
    connectionReason: async c => c === 'claude-login' ? lost : null });
  expect(choices.slice(0, 2).map(c => [c.chat, c.main])).toEqual([['primary', true], ['second', false]]);
  expect(choices.filter(c => c.connection === 'claude-login' && !c.chat)).toEqual([expect.objectContaining({ reason: lost })]);
  expect(choices.some(c => c.connection?.endsWith('-api'))).toBe(false);
  const workers = await projectChoices('worker', { ...source, options: vi.fn(source.options) });
  expect(workers.filter(c => c.model === 'claude-opus-5-5').map(c => c.effort)).toEqual(['high', 'medium']);
  expect(workers.every(c => !c.chat && !c.connection)).toBe(true);
});

it('drops a removed connection and its saved conversations, and offers it again once connected', async () => {
  let removed = true;
  const connected = async (c: string) => !(removed && c === 'claude-login');
  const without = await projectChoices('coordinator', { ...source, hidden: ['codex-api', 'claude-api'], connected });
  expect(without.some(c => c.connection === 'claude-login')).toBe(false);
  expect(without.map(c => c.chat).filter(Boolean)).toEqual(['primary']);
  removed = false;
  const back = await projectChoices('coordinator', { ...source, hidden: ['codex-api', 'claude-api'], connected });
  expect(back.filter(c => c.chat).map(c => c.chat)).toEqual(['primary', 'second']);
});
