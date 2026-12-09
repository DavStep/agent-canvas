import { describe, expect, it } from 'vitest';
import { session } from '../testSession.ts';
import { conversationSections } from './conversationSections.ts';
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

  it('orders pinned, then finished or waiting, then working, then idle, each by when it was last opened', () => {
    const hour = 3_600_000, now = 10 * hour;
    const chats = [
      session({ id: 'pinned-idle-now' }), session({ id: 'pinned-done-3h', state: 'needs_you', need: 'reply' }),
      session({ id: 'pinned-working', state: 'working' }),
      session({ id: 'idle' }), session({ id: 'stopped', stopped: true }), session({ id: 'working', state: 'working' }),
      session({ id: 'question', state: 'needs_you', need: 'question' }), session({ id: 'answered', state: 'needs_you', need: 'reply' }),
      session({ id: 'blocked-old', state: 'needs_you', need: 'permission' }),
    ].map(s => ({ id: s.id, session: s }));
    const opened = { 'pinned-idle-now': now, 'pinned-done-3h': now - 3 * hour, 'pinned-working': now - 5 * hour,
      idle: now, stopped: now - 2 * hour, question: now - hour, answered: now - 4 * hour, working: now };
    const flat = conversationSections(chats, [], { pins: ['pinned-idle-now', 'pinned-done-3h', 'pinned-working'],
      messages: { 'blocked-old': 1 }, opened, manualZones: [] });
    expect(flat).toEqual([
      { name: 'Priority', families: [['pinned-done-3h'], ['pinned-working'], ['pinned-idle-now'],
        ['question'], ['stopped'], ['answered'], ['blocked-old'], ['working']] },
      { name: 'Recent conversations', families: [['idle']] },
    ]);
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

  it('groups previously positioned chats without losing their saved sizes or manual positions', () => {
    const cards = [{ id: 'new', cardH: 80 }, { id: 'gate', cardH: 100 }];
    const frames = { new: { left: 40, top: 0, width: 270, height: 75 }, gate: { left: 0, top: 520, width: 200, height: 90 } };
    const sections = [{ name: 'Priority' as const, families: [['gate']] }, { name: 'Recent conversations' as const, families: [['new']] }];
    const grouped = zoneGeometry(cards, null, [], frames, 460, sections);
    expect(grouped.headers.map(h => h.name)).toEqual(['Recent conversations']);
    const [recent] = grouped.headers;
    const gate = grouped.boxes.get('gate')!;
    expect(gate.top).toBe(0);
    expect(gate.top + gate.height).toBeLessThanOrEqual(recent!.box.top);
    expect(grouped.boxes.get('new')).toMatchObject({ width: 270, height: 75 });
    const manual = zoneGeometry(cards, null, [], frames, 460);
    expect(manual.boxes.get('new')).toEqual(frames.new);
    expect(manual.boxes.get('gate')).toEqual(frames.gate);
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
