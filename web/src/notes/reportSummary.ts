import { requestOutcomes } from '../../../shared/reportWidget.ts';

// Read the current note, including the original seven-day format, so edits cannot
// leave a cached preview out of step with the full report.
export function reportSummary(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const tagged = (pattern: RegExp) => lines.find(line => pattern.test(line))?.replace(pattern, '');
  const quota = tagged(/^Account usage at publication · /);
  const legacy = lines.some(line => line.includes('at estimated API prices.') || line.startsWith('7-day estimated API-equivalent spend'));
  let usage: string | undefined;
  if (quota === 'Claude · usage unavailable / Codex · usage unavailable') {
    usage = 'Quota unavailable at publication.';
  } else if (quota) {
    usage = ['Account usage at publication', ...quota.split(/ \/ (?=Codex · )/)].join('\n');
  } else if (legacy) {
    usage = 'No quota snapshot recorded.';
  }
  const today = lines.find(line => /^Today (through|so far)/.test(line));
  const totals = lines.find(line => /^Canvas requests ·|^\d+ finished canvas requests/.test(line));
  const finished = today?.match(/\b(\d+) finished\b/);
  const stopped = today?.match(/\b(\d+) stopped\b/);
  const rejected = today?.match(/\b([1-9]\d*) (?:routing rejections|refusals)\b/);
  let counts: string | undefined;
  if (finished && today) {
    const items = [finished[0], stopped?.[0], rejected && `${rejected[1]} rejected`];
    if (!Number(finished[1]) && !Number(stopped?.[1])) items.unshift(today.match(/\b\d+ assignments\b/)?.[0]);
    counts = 'Report day · ' + items.filter(Boolean).join(' · ');
  } else if (totals) {
    counts = 'Past week · ' + totals.replace(/^Canvas requests · /, '')
      .replace('finished canvas requests', 'finished').replace(/(?: \(independent totals\))?\.$/, '');
  }

  // Receipts are newest first. A completed self-relay needs no action.
  const receipt = lines.find(line => line.includes(' rejected because ') && !line.includes('No relay action needed.'));
  const project = receipt?.split(' · ')[1];
  const advice = receipt?.split(/ rejected because [^.]+\. /)[1]?.split(/ Inspect (?:`|the project orchestrator)/)[0];
  const action = advice?.startsWith('At rejection the next action was an owner approval.')
    ? 'Check the approval in the originating chat.' : advice;
  const next = tagged(/^(?:Next(?: step)?|Blocker):\s*/i)
    || (action && project && `${project} · ${action}`)
    || lines.find(line => /^For optional (Claude|Codex) work under the /.test(line))
    || lines.find(line => /routing attempts failed\.|^Follow-ups outnumbered|^Check whether/.test(line));
  const outcome = tagged(/^(?:Outcome|Change):\s*/i) || counts
    || lines.find(line => line !== next && !line.startsWith('Account usage at publication · ') && !/^(?:#|\*\*Seven days through|(?:Next(?: step)?|Blocker):)/i.test(line));
  // Old reports have no widget payload. Reuse the report summary's recorded counts only.
  const weekly = totals?.match(/^(?:Canvas requests · )?(\d+) finished(?: canvas requests)? · (\d+) stopped(?: \(independent totals\))?\.$/);
  const widget = finished && stopped ? requestOutcomes('Report day', Number(finished[1]), Number(stopped[1]))
    : weekly && !lines.some(line => line.endsWith('has no routing coverage.')) ? requestOutcomes('Past week', Number(weekly[1]), Number(weekly[2])) : undefined;
  return { usage, outcome, next, widget, counts };
}
