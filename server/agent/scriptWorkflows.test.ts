import { expect, it } from 'vitest';
import { ScriptWorkflows } from './scriptWorkflows.ts';
import type { ChatItem, ChatState } from '../../shared/chat.ts';

const state = { cwd: '/fixture/game', turn: 'running', items: [] } as unknown as ChatState;
const command = (target: string, output: string | null = null): Extract<ChatItem, {kind:'tool'}> =>
  ({ id: 'cmd', kind: 'tool', at: 2, name: 'shell', tool: 'command', target, status: 'running', exitCode: null, output, diffs: [] });

it('observes only the predefined release command, tracks separate notices and ignores routine log lines', () => {
  const runs = new ScriptWorkflows([]);
  const item = command('npm run release:production');
  const banner = '> idle-wizard@1.2.3 release:production\n> RELEASE_PLAY_TRACK=production node scripts/release.js\n';
  const first = '==> discord release-start notice\n==> lint\n==> git push\n';
  const second = '==> vercel artifact promotion\n==> discord dev-logs updates\n';
  for (const target of ['cat release.log', 'echo npm run release', 'npm run release -- --help']) {
    runs.update('worker', { op:'upsert',item:command(target, banner + first) }, state);
  }
  runs.update('worker', {op:'upsert',item:{...item,output:'> another-project@1.2.3 release:production\n' + first, status:'done'}},state);
  expect(runs.views()).toEqual([]);
  runs.update('worker', {op:'upsert',item},state);
  for (const chunk of [banner.slice(0,7), banner.slice(7) + first, second]) {
    runs.update('worker', {op:'append',id:item.id,field:'output',chunk},state);
  }
  const labels = ['Post Discord start notice','Push to GitHub','Promote Vercel deployment','Post Discord completion changelog'];
  const [run] = runs.views();
  expect(run!.steps.map(s => s.title)).toEqual(labels);
  expect(run!.steps.map(s => s.state)).toEqual(['done','done','done','working']);
  runs.update('worker', {op:'upsert',item:{...item,status:'failed',exitCode:1,output:banner + first + second}},state);
  expect(run!.status).toBe('failed');
  expect(run!.steps.at(-1)?.state).toBe('failed');
  expect(new ScriptWorkflows(runs.views()).views()).toEqual([run]);
});

it('a restarted app cannot leave a release showing as running', () => {
  const runs = new ScriptWorkflows([]);
  runs.update('worker', {op:'upsert', item:command('npm run release','> idle-wizard@1.0.0 release\n==> git push\n')},state);
  expect(new ScriptWorkflows(runs.views()).views()[0]).toMatchObject({status:'interrupted', steps:[{state:'interrupted'}]});
});
