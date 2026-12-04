import { describe, expect, it } from 'vitest';
import { isMainActionTitle, recordedMainAction } from './mainActions.ts';
import type { ChatItem } from './chat.ts';

describe('primary action intent', () => {
  it.each([
    'start github CICD', 'Could you please trigger the GitHub Actions workflow?', 'Run CI/CD on main',
    'Start Discord posting', 'Post the patch notes to Discord', 'Send an announcement in our Discord',
    'Deploy the update', 'Release the update', 'Gather player feedback', 'Maybe we do 2.4.1?',
  ])('recognizes %s', title => expect(isMainActionTitle(title)).toBe(true));

  it.each([
    'Read GitHub CI/CD logs', 'Run tests', 'How do I start GitHub Actions?', "Don't post to Discord",
    'Draft release notes for Discord', 'Start Discord posting tests', 'Debug the release pipeline',
    'Publish a release checklist', 'Fix shelf spacing', 'Gather your thoughts', 'What changed in 2.4.1?', 'Check if the deployment succeeded',
  ])('keeps %s in chat', title => expect(isMainActionTitle(title)).toBe(false));
});

it('recognizes dispatch and posting tool identities, independently of their payload', () => {
  const tool = (name: string, target: string, kind: 'command' | 'mcp' = 'mcp') => recordedMainAction({
    kind: 'tool', name, tool: kind, target, id: 't', at: 2, status: 'running', diffs: [], exitCode: null, output: null,
  } satisfies ChatItem);
  expect(tool('codex_apps/github_rerun_failed_workflow_run_jobs', '123')).toBe('ci');
  expect(tool('github/run_workflow', 'build.yml')).toBe('ci');
  expect(tool('mcp__discord__send_message', 'announcement')).toBe('discord');
  expect(tool('shell', 'gh workflow run deploy.yml', 'command')).toBe('ci');
  expect(tool('shell', 'gh release create v2.0.0', 'command')).toBe('release');
  for (const cmd of ['gh run view 123', 'echo gh workflow run deploy.yml', 'gh workflow run deploy.yml --help', 'gh release create v2.0.0 --draft']) {
    expect(tool('shell', cmd, 'command')).toBeUndefined();
  }
  expect(tool('discord/get_message', 'mcp__discord__send_message')).toBeUndefined();
});
