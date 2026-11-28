import { describe, expect, it } from 'vitest';
import { handoffOf, handoffsOf, handoffTarget, isHandoffTool, toolName } from './delegation.ts';

describe('delegation: which calls hand work to other sessions', () => {
  it('knows the tools by any provider\'s name for them', () => {
    expect(toolName('mcp__canvas__send_to_session')).toBe('send_to_session');
    expect(toolName('canvas/start_task')).toBe('start_task');
    for (const t of ['start_task', 'send_to_session', 'link_sessions', 'create_chat', 'continue_chat']) expect(isHandoffTool(`mcp__canvas__${t}`)).toBe(true);
    for (const t of ['stop_session', 'stop_chat', 'cancel_queued', 'unlink_sessions', 'set_max_running', 'name_chat', 'canvas_overview', 'read_session']) expect(isHandoffTool(t)).toBe(false);
  });

  it('names where each call sent the work, from what it answered', () => {
    expect(handoffOf({ name: 'send_to_session', target: 'abc', output: 'Queued for Fix login (position 1, run r1): it is sent by itself…', failed: false }))
      .toEqual({ id: 'abc', name: 'Fix login' });
    expect(handoffOf({ name: 'link_sessions', target: 'abc', output: 'Fix login now waits for Tests (run r2); its queued prompt is sent…', failed: false }))
      .toEqual({ id: 'abc', name: 'Fix login' });
    expect(handoffOf({ name: 'start_task', target: '/w/app', output: 'Handed the task to the project orchestrator for /w/app. Its chat id is s-9.', failed: false }))
      .toEqual({ id: 's-9', name: 'Project orchestrator' });
    // Queued to start later: no session yet, only its name.
    expect(handoffOf({ name: 'start_task', target: '/w/app', output: 'Queued the task for /w/app as run r3: it goes to the project orchestrator…', failed: false }))
      .toEqual({ id: null, name: 'Project orchestrator' });
    expect(handoffOf({ name: 'create_chat', target: 'Fix login', output: 'Planned "Fix login" as plan-r4: it starts when…', failed: false }))
      .toEqual({ id: null, name: 'Fix login' });
  });

  it('a call that failed handed nothing; each session is named once', () => {
    expect(handoffOf({ name: 'send_to_session', target: 'abc', output: 'No session abc.', failed: true })).toBeNull();
    expect(handoffsOf([
      { name: 'send_to_session', target: 'abc', output: 'Sent to Fix login (abc).', failed: false },
      { name: 'continue_chat', target: 'abc', output: 'Sent to Fix login (abc).', failed: false },
      { name: 'stop_session', target: 'xyz', output: 'Stopped.', failed: false },
    ])).toEqual([{ id: 'abc', name: 'Fix login' }]);
  });

  it('reads the target from the arguments, whatever their order', () => {
    expect(handoffTarget({ prompt: 'Do it', id: 'abc' })).toBe('abc');
    expect(handoffTarget({ after: ['x'], to: 'abc' })).toBe('abc');
    expect(handoffTarget({ prompt: 'Do it', title: 'Fix login' })).toBe('Fix login');
  });
});
