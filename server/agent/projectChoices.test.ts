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
  // The conversation the menu is opened from stays, checked, and says why it cannot go on.
  const open = await projectChoices('coordinator', { ...source, hidden: ['codex-api', 'claude-api'], connected, current: 'second' });
  expect(open.filter(c => c.chat).map(c => c.chat)).toEqual(['primary', 'second']);
  expect(open.find(c => c.chat === 'second')).toMatchObject({ connection: 'claude-login', model: 'claude-opus-5-5', reason: expect.stringContaining('signed out') });
  removed = false;
  const back = await projectChoices('coordinator', { ...source, hidden: ['codex-api', 'claude-api'], connected });
  expect(back.filter(c => c.chat).map(c => c.chat)).toEqual(['primary', 'second']);
});

it('offers each signed-in subscription profile as its own orchestrator backend, with its saved chats', async () => {
  const saved = [...source.saved, { id: 'acp:work', folder: '/project', connection: 'claude-login' as const, profile: 'claude-opus-5-5|high', agent: 'claude-work' }];
  const choices = await projectChoices('coordinator', { ...source, saved, hidden: ['codex-api', 'claude-api'],
    account: async c => c === 'claude-login' ? 'Claude · owner@example.com' : undefined,
    profiles: async () => [{ agent: 'claude-work', provider: 'claude', account: 'Claude · Work' },
      { agent: 'codex-home', provider: 'codex', account: 'Codex · Home', reason: 'Install codex-acp to run an orchestrator on this profile.' }] });
  const work = choices.filter(c => c.agent === 'claude-work');
  expect(work.length).toBeGreaterThan(1);
  expect(work.every(c => c.connection === 'claude-login' && c.account === 'Claude · Work' && !c.reason)).toBe(true);
  expect(work.find(c => c.chat)).toMatchObject({ chat: 'acp:work', model: 'claude-opus-5-5', effort: 'high' });
  // The default login's saved chat is not mistaken for the profile's.
  expect(choices.find(c => c.chat === 'second')).toMatchObject({ account: 'Claude · owner@example.com' });
  expect(choices.find(c => c.chat === 'second')?.agent).toBeUndefined();
  expect(choices.filter(c => c.agent === 'codex-home')).toEqual([expect.objectContaining({ reason: expect.stringContaining('codex-acp') })]);
  // A profile that is gone takes its saved chat with it.
  const gone = await projectChoices('coordinator', { ...source, saved, hidden: ['codex-api', 'claude-api'], profiles: async () => [] });
  expect(gone.some(c => c.chat === 'acp:work' || c.agent)).toBe(false);
});

it('tells a login that could not be read apart from a signed-out one', async () => {
  const { connectionBlock } = await import('./projectChoices.ts');
  const base = { provider: 'claude' as const, email: null, plan: null, windows: [], note: null };
  const none = { missingKey: false, banner: null };
  expect(connectionBlock('claude-login', { ...none, account: { ...base, signedIn: false, unavailable: true, note: 'Claude did not answer within 10 s' } }))
    .toBe('Could not verify your Claude subscription. Refresh Account and try again.');
  expect(connectionBlock('claude-login', { ...none, account: { ...base, signedIn: false } })).toBe('Sign in to your Claude subscription to start a conversation.');
  expect(connectionBlock('claude-login', { ...none, account: { ...base, signedIn: true, subscription: true, email: 'a@example.com' } })).toBeNull();
  expect(connectionBlock('claude-api', { missingKey: true, banner: null })).toBe('Add your Claude API key in Profile to start a conversation.');
  expect(connectionBlock('claude-api', { missingKey: false, banner: null })).toBeNull();
});
