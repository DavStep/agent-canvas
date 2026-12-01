// A row of the kit (status, facts, lists): a state dot, a label, a detail at the right. State is a
// dot and a word, never a stripe. A row that opens something is a button.
import type { ReactNode } from 'react';

export const TONES = ['ok', 'warn', 'error', 'busy', 'idle', 'info'] as const;
export type Tone = (typeof TONES)[number];

export type DotTone = Tone | 'pending';
export const Dot = ({ tone }: { tone: DotTone }) => <span className={`wk-dot is-${tone}`} aria-hidden="true" />;

export function Row({ tone = 'idle', label, detail, mono, onClick, title, dot = true }: {
  tone?: Tone; label: ReactNode; detail?: ReactNode; mono?: boolean; onClick?: () => void; title?: string; dot?: boolean;
}) {
  const inner = <>
    {dot && <Dot tone={tone} />}
    <span className="wk-label-text" title={typeof label === 'string' ? label : undefined}>{label}</span>
    {detail !== undefined && detail !== '' && <span className={`wk-detail${mono ? ' is-mono' : ''}`} title={typeof detail === 'string' ? detail : undefined}>{detail}</span>}
  </>;
  return onClick
    ? <button type="button" className={`wk-row is-${tone}`} onClick={onClick} title={title}>{inner}</button>
    : <div className={`wk-row is-${tone}`} title={title}>{inner}</div>;
}
