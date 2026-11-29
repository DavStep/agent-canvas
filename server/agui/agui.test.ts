import { describe, expect, it, vi } from 'vitest';
import { EventType } from '@ag-ui/core';
import type { ChatItem } from '../../shared/chat.ts';
import { CUSTOM, type AguiEvent } from '../../shared/agui/events.ts';
import { createChatTranslator, toolName } from './chatToAgui.ts';
import { createAguiHub } from './hub.ts';
import { describeUi, UI_TOOLS, withToolEvents } from './uiTools.ts';
import type { CanvasApi } from '../agent/tools.ts';

const types = (es: AguiEvent[]) => es.map((e) => e.type);

describe('the agent chat as AG-UI events', () => {
  it('opening the same chat again gets an independent stream after a partial run', () => {
    const sent: AguiEvent[] = [];
    const hub = createAguiHub({ send: e => { sent.push(e); return true; } });
    const begin = { op: 'meta', patch: { turn: 'running' } } as const;
    const first = hub.chatStream('agent');
    first(begin);
    first(begin);
    hub.chatStream('agent')(begin);
    expect(types(sent)).toEqual([EventType.RUN_STARTED, EventType.RUN_STARTED]);
    expect(sent[0]!.runId).not.toBe(sent[1]!.runId);
  });

  it('a turn is a run: text streams, a tool call has its args, end and result', () => {
    const t = createChatTranslator('agent-1', { now: () => 1, newId: () => 'run-1' });
    const out: AguiEvent[] = [];
    out.push(...t({ op: 'meta', patch: { turn: 'running' } }));
    const tool: ChatItem = { kind: 'tool', id: 't1', at: 1, tool: 'mcp', name: 'mcp__canvas__point_at', target: 'abc', status: 'running', output: null, exitCode: null, diffs: [] };
    out.push(...t({ op: 'upsert', item: tool }));
    out.push(...t({ op: 'upsert', item: { ...tool, status: 'done', output: 'Pointed.' } }));
    out.push(...t({ op: 'upsert', item: { kind: 'assistant', id: 'a1', at: 1, text: 'Hel', streaming: true } }));
    out.push(...t({ op: 'append', id: 'a1', field: 'text', chunk: 'lo' }));
    out.push(...t({ op: 'upsert', item: { kind: 'assistant', id: 'a1', at: 1, text: 'Hello', streaming: false } }));
    out.push(...t({ op: 'meta', patch: { turn: 'idle' } }));
    expect(types(out)).toEqual([
      EventType.RUN_STARTED, EventType.TOOL_CALL_START, EventType.TOOL_CALL_ARGS, EventType.TOOL_CALL_END, EventType.TOOL_CALL_RESULT,
      EventType.TEXT_MESSAGE_START, EventType.TEXT_MESSAGE_CONTENT, EventType.TEXT_MESSAGE_CONTENT, EventType.TEXT_MESSAGE_END, EventType.RUN_FINISHED,
    ]);
    expect(out[1]).toMatchObject({ toolCallId: 't1', toolCallName: 'point_at' });
    expect(out[4]).toMatchObject({ toolCallId: 't1', content: 'Pointed.' });
    expect(out.filter((e) => e.type === EventType.TEXT_MESSAGE_CONTENT).map((e) => e.delta).join('')).toBe('Hello');
    expect(out[0]).toMatchObject({ threadId: 'agent-1', runId: 'run-1' });
  });

  it('an error notice ends the run as RUN_ERROR, closing what was open', () => {
    const t = createChatTranslator('a', { newId: () => 'r' });
    t({ op: 'upsert', item: { kind: 'assistant', id: 'a1', at: 1, text: 'x', streaming: true } });
    const out = t({ op: 'upsert', item: { kind: 'notice', id: 'n', at: 1, level: 'error', text: 'Signed out' } });
    expect(types(out)).toEqual([EventType.TEXT_MESSAGE_END, EventType.RUN_ERROR]);
  });

  it('names canvas tools by their own name', () => {
    expect(toolName('mcp__canvas__render_widget')).toBe('render_widget');
    expect(toolName('canvas/open_panel')).toBe('open_panel');
    expect(toolName('Bash')).toBe('Bash');
  });
});

function fakeUi() {
  const sent: AguiEvent[] = [];
  const hub = createAguiHub({ send: (e) => { sent.push(e); return true; }, now: () => 5 });
  const api = { ui: { state: hub.state, request: hub.request, addWidget: hub.addWidget } } as unknown as CanvasApi;
  // The page: answers every request at once.
  hub.subscribe((e) => {
    if (e.type === EventType.CUSTOM && e.name === CUSTOM.request) {
      const v = e.value as { id: string; action: string; args: Record<string, unknown> };
      queueMicrotask(() => hub.answer(v.id, { text: `did ${v.action}`, isError: false }));
    }
  });
  const call = (name: string, args: Record<string, unknown>) => UI_TOOLS.find((t) => t.name === name)!.handler(api, args);
  return { hub, sent, call };
}

describe('the UI tools', () => {
  it('render_widget validates, keeps the widget in the shared state and answers its id', async () => {
    const { hub, sent, call } = fakeUi();
    const r = await call('render_widget', { title: 'Cut off', blocks: [{ type: 'status', sessions: { state: 'interrupted' } }] });
    expect(r.isError).toBe(false);
    const id = /widget:(w-[a-z0-9-]+)/.exec(r.text)![1]!;
    expect(hub.state().widgets[id]).toMatchObject({ title: 'Cut off', at: 5 });
    expect(sent.some((e) => e.type === EventType.STATE_DELTA && (e.delta as { path: string }[])[0]!.path === `/widgets/${id}`)).toBe(true);
    expect(r.text).toMatch(/live status list of sessions that are interrupted/);
  });

  it('render_widget refuses a bad widget with the reason', async () => {
    const { hub, call } = fakeUi();
    const r = await call('render_widget', { blocks: [{ type: 'chart', kind: 'donut' }] });
    expect(r.isError).toBe(true);
    expect(Object.keys(hub.state().widgets)).toHaveLength(0);
  });

  it('render_widget on the stage asks the page to put it up', async () => {
    const { sent, call } = fakeUi();
    const r = await call('render_widget', { place: 'stage', blocks: [{ type: 'text', markdown: 'hi' }] });
    expect(r.text).toMatch(/on the stage/);
    const req = sent.find((e) => e.type === EventType.CUSTOM && e.name === CUSTOM.request)!;
    expect(req.value).toMatchObject({ action: 'stage', args: { tool: 'show_card', args: { kind: 'widget' } } });
  });

  it('open_panel goes to the page and answers what is on screen after', async () => {
    const { hub, call } = fakeUi();
    hub.report([{ op: 'replace', path: '/panels/activity/open', value: true }]);
    const r = await call('open_panel', { panel: 'activity' });
    expect(r.text).toMatch(/did open_panel/);
    expect(r.text).toMatch(/the activity log/);
  });

  it('read_ui describes the screen; without a window the tools say so', async () => {
    const { call } = fakeUi();
    expect((await call('read_ui', {})).text).toMatch(/only the canvas/);
    const none = await UI_TOOLS.find((t) => t.name === 'navigate_board')!.handler({} as CanvasApi, { fit: true });
    expect(none.isError).toBe(true);
  });

  it('a request nobody answers times out', async () => {
    vi.useFakeTimers();
    const hub = createAguiHub({ send: () => true });
    const p = hub.request('light', {}, 100);
    vi.advanceTimersByTime(150);
    expect(await p).toMatchObject({ isError: true });
    vi.useRealTimers();
  });

  it('each tool call is reported to the stream', async () => {
    const ran = vi.fn();
    const [tool] = withToolEvents([UI_TOOLS.find((t) => t.name === 'read_ui')!], ran);
    await tool!.handler({} as CanvasApi, {});
    expect(ran).toHaveBeenCalledWith('read_ui', {}, expect.objectContaining({ isError: true }));
  });

  it('describes panels, the stage and the board', () => {
    const { hub } = fakeUi();
    hub.report([
      { op: 'replace', path: '/panels/agent', value: { open: true, view: 'panel', width: 400 } },
      { op: 'replace', path: '/board/filter', value: { state: 'needs_you', zone: null, query: null } },
    ]);
    expect(describeUi(hub.state())).toMatch(/your own chat panel \(400 px wide\).*filtered to state needs_you/);
  });
});
