// On the thread's "To look at" line: opens the session's walkthrough, or, when it has none, what
// it does have (its diff, its plan). A session with nothing kept shows no button and claims nothing.
import { lookTab, TAB_LABEL } from '../../../shared/artifacts.ts';
import { openArtifacts, useArtifactCounts } from './store.ts';

export function LookOpen({ sessionId }: { sessionId: string }) {
  const counts = useArtifactCounts(sessionId);
  const tab = counts ? lookTab(counts) : null;
  if (!tab) return null;
  return <button type="button" className="af-look-open" data-testid="look-open" onClick={() => openArtifacts(sessionId, tab)}>{tab === 'walkthrough' ? 'Show evidence' : tab === 'diff' ? 'Show file changes' : 'Open ' + TAB_LABEL[tab].toLowerCase()}</button>;
}
