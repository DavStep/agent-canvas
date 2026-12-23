import { describe, expect, it } from 'vitest';
import { session } from '../testSession.ts';
import { conversationSections, type ShownOrder } from './conversationSections.ts';
import type { Conversations } from './conversations.ts';
import { zoneGeometry, PREVIEW_ID } from '../board/zoneGeometry.ts';

const prefs = { pins: ['pin'], messages: { old: 110, new: 160 }, manualZones: [] };
describe('conversation sections', () => {
  it('puts a pin first, then keeps a whole dependency family with the decision, then conversations in message order', () => {
    const make = (id: string, props = {}) => ({ id, session: session({ id, ...props }) });
    const chats = [make('old', { stateSince: 880 }), make('new'), make('pin'), make('consumer'),
      make('gate', { state: 'needs_you', need: 'permission' }), make('source'), make('legacy', { stateSince: 999 }),
      make('external', { lastPromptAt: 140, stateSince: 1000 }), make('synced', { lastPromptAt: 150 })];
    expect(conversationSections(chats, [{ from: 'gate', to: 'consumer' }, { from: 'source', to: 'consumer' }], { ...prefs, messages: { ...prefs.messages, synced: 1 } })).toEqual([
      { name: 'Priority', families: [['pin'], ['gate', 'source', 'consumer']] },
      { name: 'Recent conversations', families: [['new'], ['synced'], ['external'], ['old'], ['legacy']] },
    ]);
  });

  it('orders pinned, then blocked, questions, answered, done, working, idle, each by when it was last opened', () => {
    const hour = 3_600_000, now = 10 * hour;
    const chats = [
      session({ id: 'pinned-idle-now' }), session({ id: 'pinned-done-3h', state: 'needs_you', need: 'reply' }),
      session({ id: 'pinned-working', state: 'working' }),
      session({ id: 'idle' }), session({ id: 'stopped', stopped: true }), session({ id: 'working', state: 'working' }),
      session({ id: 'question', state: 'needs_you', need: 'question' }), session({ id: 'answered', state: 'needs_you', need: 'reply', lastPrompt: 'Why does the build fail?' }),
      session({ id: 'blocked-old', state: 'needs_you', need: 'permission' }),
    ].map(s => ({ id: s.id, session: s }));
    const opened = { 'pinned-idle-now': now, 'pinned-done-3h': now - 3 * hour, 'pinned-working': now - 5 * hour,
      idle: now, stopped: now - 2 * hour, question: now - hour, answered: now - 4 * hour, working: now };
    const flat = conversationSections(chats, [], { pins: ['pinned-idle-now', 'pinned-done-3h', 'pinned-working'],
      messages: { 'blocked-old': 1 }, opened, manualZones: [] });
    expect(flat).toEqual([
      { name: 'Priority', families: [['pinned-done-3h'], ['pinned-working'], ['pinned-idle-now'],
        ['blocked-old'], ['question'], ['answered'], ['stopped'], ['working']] },
      { name: 'Recent conversations', families: [['idle']] },
    ]);
  });

  it('moves a chat only when its pin or state changes, not when it is opened or prompted', () => {
    const hour = 3_600_000;
    const chats = (states: Record<string, Partial<Parameters<typeof session>[0]>>) =>
      Object.entries(states).map(([id, props]) => ({ id, session: session({ id, ...props }) }));
    const working = { state: 'working' as const };
    const memory: { shown?: ShownOrder } = {};
    const prefs0: Conversations = { pins: [], messages: {}, manualZones: [], opened: { a: 3 * hour, b: 2 * hour, c: hour, d: 0 } };
    const flat = (list: ReturnType<typeof chats>, prefs = prefs0) =>
      conversationSections(list, [], prefs, null, memory).flatMap(s => s.families.flat());
    expect(flat(chats({ a: working, b: working, c: working, d: {} }))).toEqual(['a', 'b', 'c', 'd']);
    // Opening c, a newer prompt to b and a status file touch on c change nothing.
    const later = { ...prefs0, opened: { ...prefs0.opened, c: 9 * hour } };
    expect(flat(chats({ a: working, b: { ...working, lastPromptAt: 8 * hour }, c: { ...working, stateSince: 9 * hour }, d: {} }), later))
      .toEqual(['a', 'b', 'c', 'd']);
    // b finishes: it goes before the working chats. c finishes too and, opened last, leads.
    expect(flat(chats({ a: working, b: { state: 'needs_you', need: 'reply' }, c: working, d: {} }), later)).toEqual(['b', 'a', 'c', 'd']);
    expect(flat(chats({ a: working, b: { state: 'needs_you', need: 'reply' }, c: { state: 'needs_you', need: 'reply' }, d: {} }), later))
      .toEqual(['c', 'b', 'a', 'd']);
    // Pinning d lifts it to the top; a new chat takes its place by state and opened time.
    expect(flat(chats({ a: working, b: { state: 'needs_you', need: 'reply' }, c: { state: 'needs_you', need: 'reply' }, d: {}, e: working }),
      { ...later, pins: ['d'], opened: { ...later.opened, e: 10 * hour } })).toEqual(['d', 'c', 'b', 'e', 'a']);
    // Without memory (Tidy) the whole zone sorts afresh.
    expect(conversationSections(chats({ a: working, b: working, c: working }), [], later).flatMap(s => s.families.flat())).toEqual(['c', 'a', 'b']);
  });

  it('keeps the orchestrator first when priorities or recent messages change', () => {
    const chats = ['project', 'new'].map(id => ({ id, session: session({ id }) }));
    const arrange = (list: typeof chats) => conversationSections(list, [], prefs, 'project');
    expect(arrange(chats)).toEqual([{ name: 'Recent conversations', families: [['project'], ['new']] }]);
    expect(arrange([...chats, { id: 'pin', session: session({ id: 'pin' }) }])).toEqual([
      { name: 'Priority', families: [['project'], ['pin']] }, { name: 'Recent conversations', families: [['new']] },
    ]);
  });

  it('keeps decisions ahead of active work and places visible dependencies together', () => {
    const now = 24 * 3_600_000;
    const chats = [
      session({ id: 'working', state: 'working' }),
      session({ id: 'recent', stateSince: now }), session({ id: 'gate', state: 'needs_you', need: 'permission' }),
      session({ id: 'dependency', stateSince: 0 }),
    ].map(s => ({ id: s.id, session: s }));
    expect(conversationSections(chats, [{ from: 'dependency', to: 'working' }], prefs)).toEqual([
      { name: 'Priority', families: [['gate'], ['dependency', 'working']] },
      { name: 'Recent conversations', families: [['recent']] },
    ]);
    const boxes = zoneGeometry(chats.map(c => ({ id: c.id, cardH: 80 })), null, [], {}, 490,
      [{ name: 'Priority', families: [['gate'], ['dependency', 'working']] }]).boxes;
    expect(boxes.get('dependency')!.top).toBe(boxes.get('working')!.top);
    expect(boxes.get('dependency')!.left).toBeLessThan(boxes.get('working')!.left);
  });

  it('uses natural sizes in sections and restores only the manual positions on ungroup', () => {
    const cards = [{ id: 'new', cardH: 80 }, { id: 'gate', cardH: 100 }];
    const frames = { new: { left: 40, top: 0, width: 270, height: 75 }, gate: { left: 0, top: 520, width: 200, height: 90 } };
    const sections = [{ name: 'Priority' as const, families: [['gate']] }, { name: 'Recent conversations' as const, families: [['new']] }];
    const grouped = zoneGeometry(cards, null, [], frames, 460, sections);
    expect(grouped.headers.map(h => h.name)).toEqual(['Recent conversations']);
    const [recent] = grouped.headers;
    const gate = grouped.boxes.get('gate')!;
    expect(gate.top).toBe(0);
    expect(gate.top + gate.height).toBeLessThanOrEqual(recent!.box.top);
    expect(grouped.boxes.get('new')).toMatchObject({ width: 232, height: 80 });
    const manual = zoneGeometry(cards, null, [], frames, 460);
    expect(manual.boxes.get('new')).toEqual({ left: 40, top: 0, width: 232, height: 80 });
    expect(manual.boxes.get('gate')).toEqual({ left: 0, top: 520, width: 232, height: 100 });
  });

  it('places thread notes with their source and offsets a recent preview below the priority band', () => {
    const sections = [{ name: 'Priority' as const, families: [['gate']] }, { name: 'Recent conversations' as const, families: [['chat']] }];
    const cards = [{ id: 'gate', cardH: 80 }, { id: 'chat', cardH: 90 }];
    const note = { id: 'thread', col: 0, top: 0, width: 210, height: 140, beside: 'gate' };
    const preview = { col: 0, top: 700, width: 190, height: 150 };
    const flow = zoneGeometry(cards, { ...preview, left: 0 }, [note], {}, Infinity, sections);
    const gate = flow.boxes.get('gate')!;
    const thread = flow.boxes.get('thread')!;
    const recent = flow.headers[0]!.box;
    expect(thread.top).toBe(gate.top);
    expect(thread.left).toBeGreaterThanOrEqual(gate.left + gate.width);
    expect(recent.top).toBeGreaterThan(thread.top + thread.height);
    expect(flow.boxes.get('chat')!.top).toBeGreaterThanOrEqual(recent.top + recent.height);
    expect(flow.boxes.get(PREVIEW_ID)!.top).toBe(700);
  });
});
