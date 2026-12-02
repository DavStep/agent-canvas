import type { SessionView } from '../../../shared/types.ts';
import { needLabel, titleOf } from '../briefing.ts';

export const SEBAS_LINK_KEY = 'canvas.sebas.link';

export function sebasLink(input: string): string | null {
  try {
    const url = new URL(input.trim());
    const id = url.searchParams.getAll('id');
    const message = url.searchParams.getAll('message_id');
    const valid = (v: string) => /^[\w~-]{1,300}$/.test(v);
    if (url.origin !== 'https://chatgpt.com' || url.username || url.password
      || !['/dots', '/dots/'].includes(url.pathname) || id.length !== 1 || !valid(id[0]!)
      || message.length > 1 || (message.length && !valid(message[0]!))) return null;
    const clean = new URL('https://chatgpt.com/dots');
    clean.searchParams.set('id', id[0]!);
    if (message[0]) clean.searchParams.set('message_id', message[0]);
    return clean.href;
  } catch { return null; }
}

export function readSebasLink(): string {
  try { return sebasLink(localStorage.getItem(SEBAS_LINK_KEY) ?? '') ?? ''; }
  catch { return ''; }
}

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, 200);

export function sebasContext(sessions: readonly SessionView[], selected: ReadonlySet<string>): string {
  return sessions.filter(s => selected.has(s.id)).map(s => {
    const state = s.state === 'needs_you' ? `needs you (${needLabel(s.need)})` : s.state;
    const details = [s.folder.split(/[\\/]/).filter(Boolean).at(-1), s.branch, s.model, s.effort]
      .flatMap((value, i) => value ? [`${['Project', 'Branch', 'Model', 'Thinking'][i]}: ${oneLine(value)}`] : []);
    return `- ${oneLine(titleOf(s))} [${s.provider}] · ${state}${details.length ? ` · ${details.join(' · ')}` : ''}`;
  }).join('\n');
}
