// What a finished turn amounts to (shared/outcome.ts), as a small badge: a dot in the state's
// colour and its words. At the top of the answer in the chat, and on the session's card, so a plan
// or an answer is never read as work done. No side stripe: the dot and the words carry it.
import { OUTCOME_LABELS, outcomeText, whereLabel, type Outcome, type OutcomeWhere } from '../../../shared/outcome.ts';
import './outcome.css';

/** Where the work went, short enough for a card: "main", "v0.0.6", "feat/x". */
function whereShort(w: OutcomeWhere): string {
  switch (w.at) {
    case 'branch': return `${w.branch} · not merged`;
    case 'main': return 'merged to main';
    case 'released': return w.version ? `released ${w.version}` : 'released';
    case 'installed': return w.version ? `installed ${w.version}` : 'installed';
  }
}

const source = (o: Outcome): string => o.note ?? (o.declared ? 'As the agent stated it' : 'Inferred from what the turn did');

/** The badge at the top of an answer. */
export function OutcomeBadge({ outcome }: { outcome: Outcome }) {
  return (
    <div className={`t-outcome is-${outcome.kind}`} role="note" aria-label={`Outcome: ${outcomeText(outcome)}`} title={source(outcome)}>
      <i className="outcome-dot" aria-hidden="true" />
      <span className="t-outcome-kind">{OUTCOME_LABELS[outcome.kind]}</span>
      {outcome.where && <span className={`t-outcome-where${outcome.where.at === 'branch' ? ' is-branch' : ''}`}>{whereLabel(outcome.where)}</span>}
      {outcome.note && <span className="t-outcome-note">{outcome.note}</span>}
    </div>
  );
}

/** The same state on a card's state line: the dot and the words, where the work went in short.
    `whereOnly`: the card's label already says the kind ("Plan ready"), so only where it went. */
export function OutcomeChip({ outcome, whereOnly = false }: { outcome: Outcome; whereOnly?: boolean }) {
  return (
    <span className={`card-outcome is-${outcome.kind}${whereOnly ? ' is-where' : ''}`} title={`${outcomeText(outcome)}. ${source(outcome)}.`}>
      {!whereOnly && <><i className="outcome-dot" aria-hidden="true" /><span className="card-outcome-label">{OUTCOME_LABELS[outcome.kind]}</span></>}
      {outcome.where && <span className="card-outcome-where">{whereOnly ? '' : '· '}{whereShort(outcome.where)}</span>}
    </span>
  );
}
