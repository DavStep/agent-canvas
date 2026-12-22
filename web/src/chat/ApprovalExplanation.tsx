import { useId, useMemo, useState } from 'react';
import type { ApprovalInfo } from '../../../shared/approvalInfo.ts';
import type { ChatItem } from '../../../shared/chat.ts';
import type { ApprovalOrigin } from './explainApproval.ts';
import { explainApproval } from './explainApproval.ts';
import { Markdown } from './Markdown.tsx';

type Item = Extract<ChatItem, { kind: 'approval' }>;
type Tool = Extract<ChatItem, { kind: 'tool' }>;

/** Keep the copy source independent of the collapsed preview. Never interpret command text as markup. */
function Command({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const [copy, setCopy] = useState('');
  const id = useId();
  const long = text.length > 160 || text.split('\n').length > 3;
  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(text);
      setCopy('Copied');
    } catch {
      setCopy('Copy failed');
    }
  }
  return (
    <section className="ask-command-section">
      <div className="ask-command-tools">
        <span className="mlabel">Command</span>
        {long && (
          <button type="button" aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Collapse' : 'Show full command'}
          </button>
        )}
        <button type="button" onClick={copyCommand} aria-label="Copy full command">
          Copy
        </button>
        {copy && <span role="status">{copy}</span>}
      </div>
      <pre id={id} className="t-ask-command">
        <code>{long && !expanded ? text.split('\n', 1)[0]!.slice(0, 135) + '…' : text}</code>
      </pre>
    </section>
  );
}

function savedScope(label: string, info?: ApprovalInfo) {
  const legacy = /^your Codex rules, [^:]+: commands starting with `([\s\S]*)`$/.exec(label);
  if (info?.prefix || legacy) {
    // Quoting tokens containing whitespace makes their boundaries explicit in a permanent rule.
    const prefix =
      info?.prefix?.map((arg) => (/^[\w./:@%+=,-]+$/.test(arg) ? arg : JSON.stringify(arg))).join(' ') ?? legacy![1];
    return (
      <>
        Runs this command and permanently allows commands starting with <code>{prefix}</code> in your Codex rules.
      </>
    );
  }
  if (info?.savedRules?.length)
    return (
      <>
        Approves this request and applies these changes to {label}.
        {label.includes('settings') && ' Changes saved in settings persist after this session.'}
        <ul>
          {info.savedRules.map((rule, i) => (
            <li key={i}>
              <code>{rule}</code>
            </li>
          ))}
        </ul>
      </>
    );
  if (label === 'this session') return 'Approves this request and remembers the permission for this session.';
  return <>Approves this request and applies the permission to {label}.</>;
}

export function ApprovalExplanation({
  item,
  tool,
  context,
  scopeId,
}: {
  item: Item;
  tool: Tool | null;
  context?: ApprovalOrigin;
  scopeId: string;
}) {
  const workspace = context?.workspace;
  const e = useMemo(() => explainApproval(item, tool, workspace), [item, tool, workspace]);
  const info = item.info;
  if (info?.projectTask) {
    const { from, to, task } = info.projectTask;
    return <>
      <h3>{item.title}</h3>
      <p className="t-ask-detail">Only you can authorize work in another project, even with Full access.</p>
      <dl className="ask-facts">
        <dt>From</dt><dd>{from}</dd>
        <dt>To</dt><dd>{to}</dd>
      </dl>
      <div className="ask-input"><span className="mlabel">Exact task</span><pre>{task}</pre></div>
      <p className="t-ask-detail">Allow once sends this text and permits one worker with Auto or Strict permissions.
        Only the outcome comes back unless you approve a reply separately.</p>
      <p className="t-ask-detail">Deny or leave unanswered for 90 seconds to send nothing.</p>
    </>;
  }
  const detail = item.detail.trim();
  const extra =
    info?.arguments ??
    (e.kind === 'plan' || (!info && !e.reason && detail !== e.command) || e.kind === 'other' ? detail : '');
  const choiceDetails: Partial<Record<typeof e.kind, string>> = {
    stdin: 'Sends input to the running command now.',
    network: 'Allows this network request now.',
    edit: 'Allows these file changes now.',
    plan: 'Approves this plan now.',
  };
  const once = info?.providerOnce ?? choiceDetails[e.kind] ?? (e.command ? 'Runs this exact command now.' : 'Allows this request now.');
  return (
    <>
      <h3>{e.summary}</h3>
      <div className="ask-reason">
        <span className="mlabel">Why</span>
        {e.reason ? <blockquote>{e.reason}</blockquote> : <p>No reason given by the agent.</p>}
      </div>
      <div className="ask-origin">
        Chat {context ? <a href={'#' + encodeURIComponent(context.id)}>{context.chat}</a> : 'unknown'} ·{' '}
        {context?.task ? (
          <>
            Task <a href={'#' + encodeURIComponent(context.task.id)}>{context.task.title}</a>
          </>
        ) : (
          'No linked task reported'
        )}
      </div>
      <dl className="ask-facts">
        <dt>Working folder</dt>
        <dd>{e.cwd ?? 'Unknown'}</dd>
        <dt>Outside writes</dt>
        <dd>
          {e.outside.length
            ? e.outside.join(', ') + (e.uncertain ? ' · other writes unknown' : '')
            : e.uncertain
              ? 'Unknown'
              : 'None identified'}
        </dd>
        {e.target && e.kind !== 'command' && e.kind !== 'plan' && (
          <>
            <dt>Target</dt>
            <dd>{e.target}</dd>
          </>
        )}
        {info?.grantRoot && (
          <>
            <dt>Write access requested</dt>
            <dd>{info.grantRoot}</dd>
          </>
        )}
        <dt>Network</dt>
        <dd>
          {e.network}
          {info?.host && ' · ' + info.host}
        </dd>
        <dt>Outside sandbox</dt>
        <dd>{info?.outsideSandbox === undefined ? 'Unknown' : info.outsideSandbox ? 'Yes' : 'No'}</dd>
        <dt>Permission trigger</dt>
        <dd>{info?.trigger?.trim() || 'Provider did not identify the rule.'}</dd>
        <dt>Risk</dt>
        <dd>
          <strong className={'ask-risk is-' + e.risk.toLowerCase()}>{e.risk}</strong>
        </dd>
      </dl>
      {e.kind === 'plan' && detail ? (
        <div className="t-ask-detail t-plan">
          <Markdown text={detail} />
        </div>
      ) : (
        extra && (
          <div className="ask-input">
            <span className="mlabel">Request details</span>
            <pre>{extra}</pre>
          </div>
        )
      )}
      {e.command ? <Command text={e.command} /> : <p className="ask-no-command">No shell command supplied.</p>}
      <dl className="ask-choices">
        <dt>Allow once</dt>
        <dd>{once}</dd>
        {item.alwaysLabel !== null && (
          <>
            <dt>Always allow</dt>
            <dd id={scopeId}>{savedScope(item.alwaysLabel, info)}</dd>
          </>
        )}
        <dt>Deny</dt>
        <dd>
          {info?.providerDeny ??
            (info?.cancelOnDeny
              ? 'Cancels this request through the provider.'
              : 'Tells the agent this request was denied. It can continue from there.')}
        </dd>
      </dl>
    </>
  );
}
