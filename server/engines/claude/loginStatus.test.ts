import { expect, it } from 'vitest';
import type { ProviderAccount } from '../../../shared/account.ts';
import { confirmClaudeLogin, type ClaudeLogin } from './loginStatus.ts';

const sdk: ProviderAccount = { provider: 'claude', signedIn: true, subscription: true, email: 'sam@example.com', plan: 'Claude Team',
  organization: 'studio-id', windows: [{ label: 'Weekly', usedPercent: 0, resetsAt: null }], note: null };
const status: ClaudeLogin = { email: sdk.email, tier: 'team', loggedIn: true, authMethod: 'claude.ai', orgId: 'studio-id', orgName: 'Studio' };
it('attaches an actual zero to the matching login and organization', () => {
  expect(confirmClaudeLogin(sdk, status)).toMatchObject({ email: sdk.email, organization: 'Studio', plan: 'team', windows: sdk.windows });
});
it.each([{ email: 'samm@example.com' }, { orgName: 'Personal', orgId: 'personal-id' }, { tier: 'free' }])(
  'keeps current metadata and drops quota across an identity, organization or tier change', change => {
    expect(confirmClaudeLogin(sdk, { ...status, ...change })).toMatchObject({ email: change.email ?? status.email, plan: change.tier ?? status.tier, windows: [] });
  });
it('retains an explicitly free login when the SDK cannot report an account or any usage', () => {
  expect(confirmClaudeLogin({ ...sdk, signedIn: false, unavailable: true, email: null, plan: null }, { ...status, tier: 'free' }))
    .toMatchObject({ signedIn: true, plan: 'free', windows: [] });
  expect(confirmClaudeLogin(sdk, { ...status, email: 'samm@example.com', tier: null })).toMatchObject({ plan: null, windows: [] });
});

it('keeps verified API-key auth when there is no interactive subscription login', () => {
  const api = { ...sdk, subscription: false, plan: 'API key', windows: [] };
  expect(confirmClaudeLogin(api, { ...status, loggedIn: false })).toBe(api);
  expect(confirmClaudeLogin({ ...api, signedIn: false, unavailable: true }, { ...status, authMethod: 'api_key' }))
    .toMatchObject({ signedIn: true, subscription: false, windows: [] });
});
