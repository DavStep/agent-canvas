import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CANVAS_TOOLS, define, type CanvasApi } from '../agent/tools.ts';
import { STAGE_TOOLS } from './stageTools.ts';
import { gatedTools, mirrorTool, runVoiceTool, voiceTools } from './voiceTools.ts';

const api = { now: () => 0 } as unknown as CanvasApi;
const calls: string[] = [];
const read = define({ name: 'look', description: 'Looks.', shape: { id: z.string() }, safe: true, readOnly: true, handler: async (_a, { id }) => { calls.push(`look ${id}`); return { text: `saw ${id}`, isError: false }; } });
const write = define({ name: 'wreck', description: 'Changes.', shape: { id: z.string() }, safe: false, handler: async (_a, args) => { calls.push(`wreck ${JSON.stringify(args)}`); return { text: 'done', isError: false }; } });

describe('mirroring the canvas tools for the realtime voice', () => {
  it('every canvas tool and stage tool is a realtime function with the same name and schema', () => {
    const tools = voiceTools(CANVAS_TOOLS);
    const names = tools.map((t) => t.name);
    expect(names.slice(0, 2)).toEqual(['wait_for_user', 'end_call']);
    for (const t of [...STAGE_TOOLS, ...CANVAS_TOOLS]) expect(names).toContain(t.name);
    const start = tools.find((t) => t.name === 'start_task')!;
    expect(start.write).toBe(true);
    expect(Object.keys((start.parameters as { properties: object }).properties)).toEqual(expect.arrayContaining(['prompt', 'folder', 'confirmed']));
    const open = tools.find((t) => t.name === 'open_session')!;
    expect(open.write).toBe(false);
    expect((open.parameters as { properties: object }).properties).not.toHaveProperty('confirmed');
    expect(open.parameters).not.toHaveProperty('$schema');
  });

  it('a mirrored call runs the same handler; a change needs confirmed, which is not passed on', async () => {
    calls.length = 0;
    expect(await runVoiceTool([read, write], api, 'look', { id: 'a' }, false)).toEqual({ text: 'saw a', isError: false });
    const held = await runVoiceTool([read, write], api, 'wreck', { id: 'b' }, false);
    expect(held.isError).toBe(true);
    expect(held.text).toContain('confirmed true');
    expect(await runVoiceTool([read, write], api, 'wreck', { id: 'b', confirmed: true }, true)).toEqual({ text: 'done', isError: false });
    expect(calls).toEqual(['look a', 'wreck {"id":"b"}']);
    expect((await runVoiceTool([read], api, 'nope', {}, true)).isError).toBe(true);
  });

  it('mirrorTool marks a change in its description', () => {
    expect(mirrorTool(write).description).toContain('ask the owner first');
    expect(mirrorTool(read).description).toBe('Looks.');
  });
});

describe('the write gate on the canvas agent’s own tools', () => {
  it('a change waits for the gate; reads never ask', async () => {
    calls.length = 0;
    const asked: string[] = [];
    let answer: string | null = 'The owner said no.';
    const tools = gatedTools([read, write], async (tool) => { asked.push(tool); return answer; });
    expect(await tools[0]!.handler(api, { id: 'x' })).toEqual({ text: 'saw x', isError: false });
    expect(await tools[1]!.handler(api, { id: 'y' })).toEqual({ text: 'The owner said no.', isError: true });
    answer = null;
    expect(await tools[1]!.handler(api, { id: 'y' })).toEqual({ text: 'done', isError: false });
    expect(asked).toEqual(['wreck', 'wreck']);
    expect(calls).toEqual(['look x', 'wreck {"id":"y"}']);
  });
});
