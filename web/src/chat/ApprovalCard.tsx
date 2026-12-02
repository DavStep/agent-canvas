// A permission request: the loudest thing on screen while it waits. Enter allows and Esc denies,
// only while the card itself has focus; answered or expired, it is one quiet line. Its look is the
// micrographics one (docs/motion.md): the working plate's circling ring in amber and a mono label
// over a hatched rule, inside a dashed amber edge. The ring is the card's only loop: it turns while
// the request waits, and stops with the app's other live marks (motion.css, Quiet).
import { memo, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { ApprovalAnswer, ChatItem } from '../../../shared/chat.ts';
import { DotGlyph } from '../micro/DotGlyph.tsx';
import { MatrixGlyph } from '../micro/MatrixGlyph.tsx';
import { HatchRule } from '../micro/HatchRule.tsx';
import { isPlan, toolRowLabel, type ToolItem } from './items/ToolRow.tsx';
import { Markdown } from './Markdown.tsx';

export type ApprovalItem = Extract<ChatItem, { kind: 'approval' }>;

/** What a key does on an approval card. `onCard`: the card itself has focus; `within`: focus is
    on the card or a control inside it. A focused button keeps its own Enter. */
export function approvalKey(e: { key: string; onCard: boolean; within: boolean; pending: boolean; modifiers: boolean }): ApprovalAnswer | null {
  if (!e.pending || e.modifiers) return null;
  if (e.key === 'Enter' && e.onCard) return 'allow';
  if (e.key === 'Escape' && e.within) return 'deny';
  return null;
}

/** The detail without a first paragraph that only repeats the command already on the tool row. */
function detailText(detail: string, tool: ToolItem | null): string {
  const [first, ...rest] = detail.split(/\n\s*\n/);
  return tool !== null && first?.trim() === tool.target.trim() ? rest.join('\n\n').trim() : detail.trim();
}

/** Codex quotes its rule prefix at the end of the scope. The command itself can contain backticks. */
function formatScope(label: string) {
  const match = /^(your Codex rules, [^:]+: commands starting with )`([\s\S]*)`$/.exec(label);
  return match ? <>{match[1]}<code>{match[2]}</code></> : label;
}

const DONE: Record<Exclude<ApprovalItem['status'], 'pending'>, string> = {
  allowed: 'Allowed', allowedAlways: 'Always allowed', denied: 'Denied', expired: 'Expired',
};

export interface ApprovalCardProps {
  item: ApprovalItem;
  progress?: string;
  /** The tool call it is about, shown at the card's top while it waits. */
  tool: ToolItem | null;
  onAnswer(answer: ApprovalAnswer): Promise<void> | void;
}

/** Drawn again only when its props change: unchanged items keep their identity (applyUpdate),
    so a streaming chat redraws only the item that grows. */
export const ApprovalCard = memo(function ApprovalCard({ item, tool, progress, onAnswer }: ApprovalCardProps) {
  const scopeId = useId();
  const card = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = item.status === 'pending';

  // A new request takes focus unless the owner is busy elsewhere (typing, another control).
  useEffect(() => {
    if (!pending) return;
    const active = document.activeElement;
    if (active === null || active === document.body) card.current?.focus({ preventScroll: true });
  }, [pending]);

  const answer = (a: ApprovalAnswer) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    Promise.resolve(onAnswer(a)).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : String(err));
    }).finally(() => setBusy(false));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const a = approvalKey({
      key: e.key, onCard: e.target === e.currentTarget, within: true, pending, modifiers: e.metaKey || e.ctrlKey || e.altKey || e.shiftKey,
    });
    if (a === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) answer(a);
  };

  if (item.status !== 'pending') {
    const label = item.status === 'allowedAlways' && item.alwaysLabel !== null ? `${DONE.allowedAlways} · ${item.alwaysLabel}` : DONE[item.status];
    return (
      <div className={`t-asked is-${item.status}`} role="group" aria-label="Permission request">
        <span className="t-asked-title">{item.title}</span>
        <span className="t-asked-status">{label}</span>
      </div>
    );
  }

  // A plan is read and approved here: all of it, as Markdown.
  const plan = tool !== null && isPlan(tool);
  const command = tool?.tool === 'command' ? tool.target : null;
  const detail = plan ? item.detail.trim() : detailText(item.detail, tool);
  const toolLabel = tool ? toolRowLabel(tool) : null;
  return (
    <div ref={card} className="t-ask" role="group" aria-label="Permission request" tabIndex={0} onKeyDown={onKeyDown}>
      <div className="t-ask-head">
        <MatrixGlyph state="working" tone="needs" />
        <span className="mlabel t-ask-state">Waiting for you{progress && ` · ${progress}`}</span>
        {tool !== null && toolLabel !== null && (
          <span className="t-ask-tool">
            <span className="mlabel">{plan ? 'Plan' : toolLabel.name}</span>
            {command === null && !plan && <span className="target" title={tool.target}>{toolLabel.target}</span>}
            {toolLabel.added !== null && (
              <span className="m"><span className="plus">+{toolLabel.added}</span><span className="minus">−{toolLabel.removed}</span></span>
            )}
          </span>
        )}
      </div>
      <HatchRule />
      <div className="t-ask-body">
        <h3>{item.title}</h3>
        {detail !== '' && (plan
          ? <div className="t-ask-detail t-plan"><Markdown text={detail} /></div>
          : <p className="t-ask-detail">{detail}</p>)}
        {command && <pre className="t-ask-command"><code>{command}</code></pre>}
        {item.alwaysLabel !== null && (
          <p className="t-ask-note" id={scopeId}>Always allow applies to {formatScope(item.alwaysLabel)}.</p>
        )}
        <div className="t-ask-actions">
          <button type="button" className="t-btn allow" disabled={busy} onClick={() => answer('allow')}>Allow once</button>
          {item.alwaysLabel !== null && (
            <button type="button" className="t-btn outline" disabled={busy} aria-describedby={scopeId} title={`Saved to ${item.alwaysLabel}`} onClick={() => answer('allowAlways')}>
              <DotGlyph name="key" />Always allow
            </button>
          )}
          <button type="button" className="t-btn ghost" disabled={busy} onClick={() => answer('deny')}>Deny</button>
          <span className="t-ask-keys mlabel" aria-hidden="true"><kbd>↵</kbd><span>allow</span><kbd>esc</kbd><span>deny</span></span>
        </div>
        {error !== null && <p className="t-ask-error" role="alert">{error}</p>}
      </div>
    </div>
  );
});
