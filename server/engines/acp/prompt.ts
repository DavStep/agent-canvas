// A message as an ACP prompt (session/prompt's content blocks). Files attached by path come as the
// `@"<path>"` mentions shared/attachments.ts writes (the chat shows them as file chips) and go as
// `resource_link` blocks, which every ACP agent takes. Images go as `image` blocks when the agent
// says it takes them (promptCapabilities.image, AcpConnection.canImage); otherwise they are saved
// as files and linked, with a line saying why, so the agent can still open them.
import { providerImages } from '../providerImages.ts';
import { isClaudeAdapter, type AcpAgentConfig } from '../../../shared/acp.ts';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type * as acp from '@agentclientprotocol/sdk';
import { splitFiles } from '../../../shared/attachments.ts';
import type { ImageRef } from '../../../shared/chat.ts';
import { mediaTypes } from '../../../shared/chatMedia.ts';

export interface PromptOptions {
  /** The agent takes `image` blocks. */
  image: boolean;
  agent?: Pick<AcpAgentConfig, 'command' | 'env'>;
  bedrock?: string;
  /** Keeps originals when sent as smaller copies or linked for a text-only agent. */
  keepImages?(images: ImageRef[]): Promise<{ name: string; path: string }[]>;
}

function link(file: { name: string; path: string }, mime?: string): acp.ContentBlock {
  const mimeType = mime ?? mediaTypes[path.extname(file.path).slice(1).toLowerCase()];
  return { type: 'resource_link', name: file.name, uri: pathToFileURL(file.path).href, ...(mimeType ? { mimeType } : {}) };
}

export async function promptBlocks(message: string, images: ImageRef[], opts: PromptOptions): Promise<acp.ContentBlock[]> {
  const { text, files } = splitFiles(message);
  const blocks: acp.ContentBlock[] = text !== '' ? [{ type: 'text', text }] : [];
  const links = files.map(f => link(f));
  if (opts.image && images.length) {
    // The ACP SDK's default inbound NDJSON frame is 32 MiB. Account for the
    // escaped text and links, leaving 8 KiB for RPC and image block headers.
    const frameBudget = 32 * 1024 * 1024 - 8192 - Buffer.byteLength(JSON.stringify([...blocks, ...links]));
    const prepared = await providerImages(images, { frameBudget, claude: isClaudeAdapter(opts.agent),
      bedrock: opts.agent?.env.CLAUDE_CODE_USE_BEDROCK ?? opts.bedrock, keepImages: opts.keepImages });
    for (const img of prepared) {
      const data = /^data:[^;,]+;base64,(.*)$/s.exec(img.dataUrl)?.[1];
      if (data !== undefined) blocks.push({ type: 'image', mimeType: img.mime, data });
    }
  } else if (images.length > 0) {
    const kept = opts.keepImages ? await opts.keepImages(images) : [];
    const count = `${images.length} image${images.length === 1 ? '' : 's'}`;
    blocks.push({ type: 'text', text: kept.length > 0
      ? `[This agent does not take images, so the ${count} attached are linked as files.]`
      : `[${count} attached could not be sent: this agent does not take images.]` });
    blocks.push(...kept.map((f, i) => link(f, images[i]?.mime)));
  }
  blocks.push(...links);
  return blocks;
}
