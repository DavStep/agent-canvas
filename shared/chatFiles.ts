import { splitFiles } from './attachments.ts';
import { readBrief } from './brief.ts';
import type { ChatItem } from './chat.ts';
import { mediaLink, mediaLinkPattern } from './chatMedia.ts';
import { finalAnswer } from './finalAnswer.ts';

// Main checks the completed reply link or sent video attachment before looking
// at the disk. Only completed replies support Save As.
export type ChatFileAction = 'info' | 'save' | 'reveal' | 'open';
export type ChatFileResult = { status: 'available'; size: number; incomplete?: boolean } |
  { status: 'missing' | 'exists' | 'same' | 'cancelled' | 'saved' | 'opened' | 'error' };

const fileName = /\/[^/]+\.[a-z0-9]+$/i;

function localPath(target: string): string | null {
  const bracketed = target.startsWith('<') && target.endsWith('>');
  let file = bracketed ? target.slice(1, -1) : target;
  const url = file.startsWith('file:///');
  if (url) file = file.slice('file://'.length);
  if (!file.startsWith('/') || file.length > 4096 || /[?#]/.test(file)) return null;
  if (url || !bracketed) {
    try { file = decodeURIComponent(file); } catch { return null; }
  }
  if (/[\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(file)
    || file.slice(1).split('/').some(step => !step || step === '.' || step === '..')) return null;
  return file;
}

/** Finder can reveal source links without doing a metadata lookup for each citation. */
export function citationPath(target: string): string | null {
  const file = localPath(target.replace(/(?::\d+(?::\d+)?|#L\d+(?:C\d+)?(?:-L?\d+)?)(?=>?$)/i, ''));
  return file && fileName.test(file) ? file : null;
}

// Location isn't intent. Explicit delivery works for any safe local filename,
// including source code and files with no extension.
export function chatFileLink(target: string, label: string): string | null {
  const file = localPath(target);
  return file && explicit(file, label) ? file : null;
}

function explicit(file: string, label: string) {
  const action = label.trim().replace(/^[*_]+/, '');
  if (/^(?:download|save as|requested file|your download)\b|\(download\)$/i.test(action)) return true;
  // Short archive labels in older answers.
  return /^zip$/i.test(action) && /\.zip$/i.test(file);
}

// Infer only a named owner request. A mention in an attachment header, a
// worker's instructions, an upstream answer or injected knowledge isn't one.
function requests(text: string): string[] {
  const { mark, body } = readBrief(splitFiles(text).text);
  if (mark) return [];
  const ask = body.split(/\n(?:## Project knowledge|Upstream result from )/, 1)[0]!.toLowerCase();
  const objects: string[] = [];
  for (const sentence of ask.split(/[!?;\n]|\.\s/)) {
    if (/\b(?:no|never|avoid|don['’]t|do not|without|how to)\b/.test(sentence)) continue;
    const verb = /\b(?:create|write|generate|make|export|attach|send|give|deliver|provide|download|save|return|want|need|share)\b/.exec(sentence);
    if (verb) objects.push(sentence.slice(verb.index + verb[0].length).trim());
  }
  return objects;
}

function requested(objects: string[], path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  return objects.some(object => {
    const at = object.indexOf(name);
    if (at >= 0 && !/[\w.-]/.test(object[at - 1] ?? '') && !/[\w-]/.test(object[at + name.length] ?? '')) return true;
    // A requested format and subject, e.g. "give me a Markdown report".
    const parts = name.match(/^(.+)\.([a-z0-9]+)$/);
    if (!parts) return false;
    const format = parts[2] === 'md' ? 'markdown' : parts[2]!;
    const subject = parts[1]!.replace(/[-_]/g, ' ');
    return object.includes(format + ' ' + subject) || object.includes(subject + ' in ' + format);
  });
}

type Assistant = Extract<ChatItem, { kind: 'assistant' }>;
type Offer = { file: string; label: string; explicit: boolean };

const codeOrLink = new RegExp(/`+.*?`+/.source + '|' + mediaLinkPattern.source, 'g');

function offers(item: Assistant): Offer[] {
  if (item.streaming || item.commentary || !item.text.includes('](')) return [];
  const result: Offer[] = [];
  // Preserve legacy bundles (e.g. a Download ZIP bullet followed by Open
  // example and Read instructions). A separate paragraph is a new context.
  let bundle = false, fence = '';
  for (const line of item.text.split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark?.startsWith(fence)) fence = '';
      continue;
    }
    if (mark) { fence = mark; continue; }
    const bullet = /^\s*[-+*]\s+\[/.test(line);
    if (!bullet) bundle = false;
    for (const m of line.matchAll(codeOrLink)) {
      if (!m[2]) continue;
      const label = m[1]!, target = m[2]!;
      const file = localPath(target);
      if (!file || mediaLink(target, label)) continue;
      const direct = explicit(file, label);
      if (!direct && (!fileName.test(file) || /^(?:previous|prior|old|earlier)\b/i.test(label))) continue;
      const companion: boolean = bundle && bullet && /^(?:open|read)\s/i.test(label);
      result.push({ file, label, explicit: direct || companion });
      bundle = bullet && (direct || companion);
    }
  }
  return result;
}

export type Deliveries = ReadonlyMap<string, string>;

/** Choose a single link per path across a turn's completed answer parts. A
 * later explicit Download wins over a plain mention. No directory discovery. */
export function replyDeliveries(items: readonly ChatItem[], only?: string): Map<string, Deliveries> {
  const result = new Map<string, Map<string, string>>();
  let start = 0, prompt = '';
  for (let i = 0; i <= items.length; i++) {
    const item = items[i];
    if (item && (item.kind !== 'user' || item.questionAnswers)) continue;
    if (i > start) {
      const turn = items.slice(start, i);
      if (!only || turn.some(t => t.id === only)) {
        let objects: string[] | undefined;
        const picked = new Map<string, Offer & { id: string }>();
        for (const answer of finalAnswer(turn)) {
          for (const offer of offers(answer)) {
            const prior = picked.get(offer.file);
            if (prior?.explicit) continue;
            if (!offer.explicit && (prior || !requested(objects ??= requests(prompt), offer.file))) continue;
            picked.set(offer.file, { ...offer, id: answer.id });
          }
        }
        for (const { id, file, label } of picked.values()) {
          if (!result.has(id)) result.set(id, new Map());
          result.get(id)!.set(file, label);
        }
        if (only) break;
      }
    }
    prompt = item?.text ?? '';
    start = i + 1;
  }
  return result;
}

// Only offer explicit Open for documents. Archives and unrecognised files get Finder.
export const canOpenChatFile = (file: string) => /\.(?:pdf|html?|md|txt)$/i.test(file);
