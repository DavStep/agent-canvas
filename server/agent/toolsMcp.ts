// A project orchestrator's tools for an agent that takes MCP over stdio (an ACP adapter running a
// named subscription profile). Like the browser's (server/browser/mcp.ts): the agent starts
// `/usr/bin/nc -U <socket>`, a pipe to a Unix socket this app listens on, one per conversation,
// in a folder only the owner can read. The socket is the identity; no token goes on a command line.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { NC, serveMcp } from '../browser/mcp.ts';
import type { StdioServer } from '../browser/offer.ts';
import { SERVER_NAME, type CanvasApi, type CanvasTool } from './tools.ts';

let folder: string | null = null;
const socketFolder = () => {
  if (!folder) { folder = mkdtempSync(path.join(os.tmpdir(), 'act-')); chmodSync(folder, 0o700); }
  return folder;
};

/** The tools list an MCP client is given, as Claude's in-process server would list them. */
export function mcpToolList(tools: readonly CanvasTool[]) {
  return tools.map(t => ({
    name: t.name, description: t.description, inputSchema: z.toJSONSchema(z.object(t.shape)),
    annotations: { readOnlyHint: t.readOnly },
  }));
}

/** A socket serving these tools, and the command that pipes an agent to it. */
export function canvasToolsStdio(tools: readonly CanvasTool[], api: CanvasApi): StdioServer {
  const file = path.join(socketFolder(), `${randomBytes(8).toString('hex')}.sock`);
  const sockets = new Set<net.Socket>();
  const listed = mcpToolList(tools);
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    serveMcp(socket, async (name, args) => {
      const tool = tools.find(t => t.name === name);
      return tool ? tool.handler(api, args) : { isError: true, text: `Unknown tool ${name}.` };
    }, '1', { name: SERVER_NAME, title: 'Agent canvas', tools: () => listed });
  });
  server.on('error', () => {});
  server.listen(file);
  let released = false;
  return {
    name: SERVER_NAME, command: NC, args: ['-U', file], env: {},
    release: () => {
      if (released) return;
      released = true;
      for (const s of sockets) s.destroy();
      server.close();
      rmSync(file, { force: true });
    },
  };
}
