// A call's words folded into turns, what a call is called, and the record a realtime call leaves
// in the canvas agent's chat.
//
// Adapted from voicestage by snek-git, used with permission (web/js/call.js createCallTranscript,
// web/js/voiceTitle.js). See NOTICE.
import { CALL_RECORD_MARK } from '../../../shared/voice.ts';

export type Speaker = 'owner' | 'agent';
export interface Turn { speaker: Speaker; text: string }
export interface ToolLine { name: string; args: Record<string, unknown>; result: string; isError: boolean }

/** Each side's caption fills its last turn while it is that side's, and starts a new one
    otherwise, so a reply that spans tool calls stays one turn. An empty caption marks the start
    of a new segment, which is joined on rather than written over. */
export function createTranscript() {
  const turns: (Turn & { before?: string })[] = [];
  const fresh: Record<Speaker, boolean> = { owner: false, agent: false };
  const fill = (speaker: Speaker, text: string) => {
    if (!text) { fresh[speaker] = true; return; }
    const last = turns.at(-1);
    if (last?.speaker === speaker) {
      if (fresh[speaker] && last.text.trim()) last.before = `${last.text.trim()} `;
      last.text = (last.before ?? '') + text;
    } else turns.push({ speaker, text });
    fresh[speaker] = false;
  };
  return {
    heard: (text: string) => fill('owner', text),
    said: (text: string) => fill('agent', text),
    turns: (): Turn[] => turns.filter((t) => t.text.trim()).map((t) => ({ speaker: t.speaker, text: t.text.trim() })),
  };
}

const LEAD_INS = ["i would like to", "i'd like to", 'i want to', 'i need to', 'can you', 'could you', 'would you', 'will you', 'can we', 'could we', 'can i', 'could i', "let's", 'please', 'hello', 'okay', 'yeah', 'just', 'hey', 'hi', 'ok', 'so', 'um', 'uh'];
const VERBS_TAKING_ME = ['show', 'give', 'get', 'find', 'tell', 'bring', 'open'];
const ARTICLES = ['the', 'a', 'an', 'my', 'our'];

const withoutLeadIns = (text: string): string => {
  const lead = LEAD_INS.find((p) => text === p || text.startsWith(`${p} `));
  return lead === undefined ? text : withoutLeadIns(text.slice(lead.length).trimStart());
};

/** A call is named after what the owner asked ("Can you show me what needs me" is "Show what
    needs me"), or "" while they have said too little. */
export function callTitle(said: string): string {
  const plain = said.toLowerCase().replace(/[.?!,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  const words = withoutLeadIns(plain).replace(/ please$/, '').split(' ').filter(Boolean);
  if (words.length > 1 && VERBS_TAKING_ME.includes(words[0]!)) {
    if (words[1] === 'me' || words[1] === 'us') words.splice(1, 1);
    if (words[1] !== undefined && ARTICLES.includes(words[1])) words.splice(1, 1);
  }
  if (words.length < 2) return '';
  let title = '';
  for (const word of words) {
    if (title && title.length + 1 + word.length > 60) return `${title}…`;
    title = title ? `${title} ${word}` : word[0]!.toUpperCase() + word.slice(1);
  }
  return title;
}

const brief = (v: unknown, n: number): string => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

/** What a finished realtime call leaves in the canvas agent's chat, so the agent knows what was
    said and done (server/agent/prompt.ts tells it not to redo any of it). */
export function callRecord(turns: Turn[], tools: ToolLine[], minutes: number): string {
  const lines = [`${CALL_RECORD_MARK} (realtime voice, ${minutes < 1 ? 'under a minute' : `${Math.round(minutes)} min`}):`];
  for (const t of turns) lines.push(`${t.speaker === 'owner' ? 'Owner' : 'Agent'}: ${t.text}`);
  if (tools.length > 0) {
    lines.push('', 'Tools the voice ran:');
    for (const t of tools) lines.push(`- ${t.name}(${brief(t.args, 120)}) → ${t.isError ? 'error: ' : ''}${brief(t.result, 160)}`);
  }
  return lines.join('\n');
}
