import { describe, expect, test } from 'vitest';
import type { ChatItem, ChatState } from '../../shared/chat.ts';
import { classifyClaudeTool } from '../engines/claude/map.ts';
import { captureChat, checkLabel, commandPaths, isCheckCommand, planFromText, tasksFromTodoText, testSummary, versionIn } from './capture.ts';
import { parseManifest, readManifest } from './manifest.ts';

type Tool = Extract<ChatItem, { kind: 'tool' }>;
let n = 0;
const tool = (over: Partial<Tool> & Pick<Tool, 'name'>): Tool => ({
  kind: 'tool', id: `t${++n}`, at: n * 1000, tool: 'other', target: '', status: 'done', output: null, exitCode: null, diffs: [], ...over,
});
const user = (text: string): ChatItem => ({ kind: 'user', id: `u${++n}`, at: n * 1000, text, images: [] });
const answer = (text: string, over: Partial<Extract<ChatItem, { kind: 'assistant' }>> = {}): ChatItem =>
  ({ kind: 'assistant', id: `a${++n}`, at: n * 1000, text, streaming: false, ...over });
const chat = (items: ChatItem[], plan?: ChatState['plan']) => ({ items, plan });

describe('the plan', () => {
  test("plan mode's output is the plan, whole", () => {
    const shape = classifyClaudeTool('ExitPlanMode', { plan: '# Fix the login\n\n1. Read auth.ts\n2. Patch it' });
    const c = captureChat(chat([user('fix login'), tool({ name: 'ExitPlanMode', target: shape.target, output: shape.output ?? null })]));
    expect(c.plan).toMatchObject({ title: 'Fix the login', source: 'plan-mode' });
    expect(c.plan!.markdown).toContain('2. Patch it');
  });

  test('a message that lays a plan out is the plan; an ordinary answer is not', () => {
    expect(planFromText("Here's the plan:\n\n1. Read the reader\n2. Add the cache\n3. Test it")).toMatchObject({ title: 'Plan' });
    expect(planFromText('## Implementation plan\n\n- one\n- two')).toMatchObject({ title: 'Implementation plan' });
    expect(planFromText('I fixed the bug.\n\n- changed a\n- changed b')).toBeNull();
    expect(planFromText('Plan: do it all at once.')).toBeNull(); // no steps listed
    const c = captureChat(chat([user('how?'), answer('Plan:\n\n1. One\n2. Two'), answer('Done, all good.')]));
    expect(c.plan).toMatchObject({ source: 'message' });
    expect(c.plan!.markdown).toContain('1. One');
  });

  test('with no plan written out, the to-dos are the plan', () => {
    const todo = classifyClaudeTool('TodoWrite', { todos: [{ content: 'Read it', status: 'completed' }, { content: 'Fix it', status: 'pending' }] });
    const c = captureChat(chat([tool({ name: 'TodoWrite', target: todo.target, output: todo.output ?? null })]));
    expect(c.plan).toMatchObject({ source: 'todos', markdown: '1. Read it\n2. Fix it' });
  });

  test('a chat with neither has no plan', () => {
    expect(captureChat(chat([user('hi'), answer('Hello.')])).plan).toBeNull();
  });
});

describe('the task list', () => {
  test("TodoWrite's row text reads back as tasks, the latest list winning", () => {
    expect(tasksFromTodoText('✓ Read it\n▸ Fixing it\n○ Test it')).toEqual([
      { label: 'Read it', status: 'done' }, { label: 'Fixing it', status: 'active' }, { label: 'Test it', status: 'pending' },
    ]);
    const c = captureChat(chat([
      tool({ name: 'TodoWrite', output: '○ Read it\n○ Fix it' }),
      tool({ name: 'TodoWrite', output: '✓ Read it\n▸ Fixing it' }),
    ]));
    expect(c.tasks!.items.map((t) => t.status)).toEqual(['done', 'active']);
  });

  test("Claude's task tools replay into a list", () => {
    const create = (subject: string) => classifyClaudeTool('TaskCreate', { subject, description: 'x' }).target;
    const update = (taskId: string, status: string) => classifyClaudeTool('TaskUpdate', { taskId, status }).target;
    expect(update('2', 'in_progress')).toBe('#2 → in_progress');
    const c = captureChat(chat([
      tool({ name: 'TaskCreate', target: create('Read it'), output: 'Task #1 created successfully: Read it' }),
      tool({ name: 'TaskCreate', target: create('Fix it'), output: 'Task #2 created successfully: Fix it' }),
      tool({ name: 'TaskCreate', target: create('Drop it'), output: 'Task #3 created successfully: Drop it' }),
      tool({ name: 'TaskUpdate', target: update('1', 'completed') }),
      tool({ name: 'TaskUpdate', target: update('2', 'in_progress') }),
      tool({ name: 'TaskUpdate', target: update('3', 'deleted') }),
    ]));
    expect(c.tasks!.items).toEqual([{ label: 'Read it', status: 'done' }, { label: 'Fix it', status: 'active' }]);
  });

  test("Codex's and ACP's live plan is the task list", () => {
    const c = captureChat(chat([user('go')], [{ step: 'Map the schema', status: 'completed' }, { step: 'Build the chart', status: 'inProgress' }, { step: 'Test', status: 'pending' }]));
    expect(c.tasks!.items).toEqual([{ label: 'Map the schema', status: 'done' }, { label: 'Build the chart', status: 'active' }, { label: 'Test', status: 'pending' }]);
  });
});

describe('edits, checks and evidence', () => {
  test('only edits that went through are changes', () => {
    const diffs = [{ path: '/p/a.ts', unified: '@@ -1 +1 @@\n-a\n+b\n', added: 1, removed: 1 }];
    const c = captureChat(chat([
      tool({ name: 'Edit', tool: 'edit', target: '/p/a.ts', diffs }),
      tool({ name: 'Edit', tool: 'edit', target: '/p/b.ts', status: 'denied', diffs: [{ ...diffs[0]!, path: '/p/b.ts' }] }),
      tool({ name: 'Edit', tool: 'edit', target: '/p/c.ts', status: 'waiting', diffs: [{ ...diffs[0]!, path: '/p/c.ts' }] }),
    ]));
    expect(c.edits.map((e) => e.path)).toEqual(['/p/a.ts']);
  });

  test('commands that check the work become pass/fail items, the last run of each winning', () => {
    expect(isCheckCommand('cd web && npm test 2>&1 | tail -5')).toBe(true);
    expect(isCheckCommand('npm run typecheck')).toBe(true);
    expect(isCheckCommand('git status')).toBe(false);
    expect(isCheckCommand('cat latest-test.txt')).toBe(false);
    expect(checkLabel('cd web && npm test 2>&1 | tail -5')).toBe('npm test');
    expect(testSummary(' Test Files  3 passed (3)\n      Tests  41 passed | 2 failed (43)\n')).toBe('2 failed, 41 passed');
    expect(testSummary('Tests:       1 failed, 42 passed, 43 total')).toBe('1 failed, 42 passed');
    expect(testSummary('  12 passed (34.5s)')).toBe('12 passed');
    expect(testSummary('compiled fine')).toBeNull();
    const c = captureChat(chat([
      tool({ name: 'Bash', tool: 'command', target: 'npm test', status: 'failed', exitCode: 1, output: 'Tests  1 failed | 41 passed (42)' }),
      tool({ name: 'Bash', tool: 'command', target: 'npm run typecheck', exitCode: 0, output: '' }),
      tool({ name: 'Bash', tool: 'command', target: 'ls', exitCode: 0 }),
      tool({ name: 'Bash', tool: 'command', target: 'npm test', exitCode: 0, output: 'Tests  42 passed (42)' }),
    ]));
    expect(c.checks).toEqual([
      { label: 'npm run typecheck', status: 'pass' },
      { label: 'npm test', status: 'pass', detail: '42 passed' },
    ]);
  });

  test('paths named in commands and answers, and media tools returned, are evidence to look for', () => {
    expect(commandPaths('screencapture -x /tmp/verify-login/after.png && ls ~/shots')).toEqual(['/tmp/verify-login/after.png', '~/shots']);
    const c = captureChat(chat([
      tool({ name: 'Bash', tool: 'command', target: 'screencapture /tmp/verify-login/after.png', exitCode: 0 }),
      tool({ name: 'mcp__browser__screenshot', tool: 'mcp', media: [{ kind: 'image', src: 'data:image/png;base64,AAAA' }] }),
      answer('The recording is in /tmp/verify-login/run.mp4. I will also save more to /tmp/later.'),
    ]));
    expect(c.paths).toContain('/tmp/verify-login/after.png');
    expect(c.paths).toContain('/tmp/verify-login/run.mp4');
    // A plan to save something is not a file to look for.
    expect(c.paths).not.toContain('/tmp/later');
    expect(c.media).toEqual([expect.objectContaining({ kind: 'image', src: 'data:image/png;base64,AAAA' })]);
  });

  test('the version an answer says it installed', () => {
    expect(versionIn('Installed 0.2.31 and checked it in the app.')).toBe('0.2.31');
    expect(versionIn('Agent canvas is now running v0.2.31.')).toBe('0.2.31');
    expect(versionIn('Bumped lodash from 4.17.20.')).toBeNull();
    expect(captureChat(chat([answer('Released as 0.2.40; tests pass.')])).version).toBe('0.2.40');
  });
});

describe('the walkthrough manifest', () => {
  test('a manifest with a title, a version, checks and captioned media reads whole', () => {
    const r = parseManifest({
      title: 'Reconnect dialog', version: '0.2.31', summary: 'It fades now.',
      checks: [{ label: 'npm test', status: 'pass', detail: '412 passed' }, { label: 'Manual check', status: 'fail' }],
      media: [{ file: 'after.png', caption: 'After' }, { file: 'clips/run.mp4' }],
    });
    expect(r).toEqual({ ok: true, manifest: {
      title: 'Reconnect dialog', version: '0.2.31', summary: 'It fades now.',
      checks: [{ label: 'npm test', status: 'pass', detail: '412 passed' }, { label: 'Manual check', status: 'fail' }],
      media: [{ file: 'after.png', caption: 'After' }, { file: 'clips/run.mp4' }],
    } });
  });

  test('only a title is needed', () => {
    expect(parseManifest({ title: 'Done' })).toEqual({ ok: true, manifest: { title: 'Done', checks: [], media: [] } });
  });

  test('media must stay inside the folder: no absolute path, no "..", no hidden folder, no address', () => {
    for (const file of ['/etc/passwd', '../other/a.png', 'a/../../b.png', '.canvas/x.png', '~/a.png', 'https://example.com/a.png\\x']) {
      expect(parseManifest({ title: 'x', media: [{ file }] }).ok, file).toBe(false);
    }
  });

  test('a broken manifest says what is wrong', () => {
    expect(readManifest('{nope')).toMatchObject({ ok: false, issues: expect.stringContaining('not JSON') });
    expect(parseManifest({ title: 'x', checks: [{ label: 'a', status: 'maybe' }] })).toMatchObject({ ok: false, issues: expect.stringContaining('checks.0.status') });
    expect(parseManifest({ checks: [] })).toMatchObject({ ok: false, issues: expect.stringContaining('title') });
  });
});
