import net from 'node:net';
import { expect, it } from 'vitest';
import { z } from 'zod';
import type { CanvasApi, CanvasTool } from './tools.ts';
import { canvasToolsStdio } from './toolsMcp.ts';

it("serves an orchestrator's tools over its socket, and stops when released", async () => {
  const seen: unknown[] = [];
  const tools: CanvasTool[] = [{ name: 'start_task', description: 'Start a worker.', shape: { prompt: z.string() }, safe: false, readOnly: false,
    handler: async (_api, args) => { seen.push(args); return { isError: false, text: 'started worker-1' }; } }];
  const server = canvasToolsStdio(tools, {} as CanvasApi);
  expect(server).toMatchObject({ name: 'canvas', command: '/usr/bin/nc' });
  const socket = server.args[1]!;
  await new Promise(r => setTimeout(r, 20));
  const replies = await new Promise<Array<{ id: number; result: Record<string, unknown> }>>((resolve, reject) => {
    const c = net.connect(socket);
    let buffer = '';
    const out: Array<{ id: number; result: Record<string, unknown> }> = [];
    c.on('data', d => {
      buffer += d;
      for (let at = buffer.indexOf('\n'); at !== -1; at = buffer.indexOf('\n')) {
        out.push(JSON.parse(buffer.slice(0, at)));
        buffer = buffer.slice(at + 1);
      }
      if (out.length === 3) { c.end(); resolve(out); }
    });
    c.on('error', reject);
    for (const [id, method, params] of [[1, 'initialize', {}], [2, 'tools/list', {}], [3, 'tools/call', { name: 'start_task', arguments: { prompt: 'Fix it' } }]] as const)
      c.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const byId = new Map(replies.map(r => [r.id, r.result]));
  expect(byId.get(1)).toMatchObject({ serverInfo: { name: 'canvas', title: 'Agent canvas' }, capabilities: { tools: {} } });
  expect(byId.get(2)?.tools).toEqual([expect.objectContaining({ name: 'start_task', inputSchema: expect.objectContaining({ type: 'object' }) })]);
  expect(byId.get(3)).toEqual({ content: [{ type: 'text', text: 'started worker-1' }], isError: false });
  expect(seen).toEqual([{ prompt: 'Fix it' }]);
  server.release();
  await expect(new Promise((resolve, reject) => net.connect(socket).on('connect', resolve).on('error', reject))).rejects.toThrow();
});
