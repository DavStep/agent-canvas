import { useCallback, useEffect, useRef, useState } from 'react';
import type { PreviewCommand, PreviewState } from '../../../shared/bridge.ts';
import type { ProjectResult } from '../../../shared/projectRun.ts';
import { usePreviewPlacement } from '../preview/usePreviewPlacement.ts';
import { useOverlayOpen } from '../preview/useOverlayOpen.ts';
import { loadFailure } from '../preview/loadFailure.ts';

export function RunPreview({ root, result }: { root: string; result: ProjectResult }) {
  const frame = useRef<HTMLDivElement>(null);
  const covered = useOverlayOpen();
  const [state, setState] = useState<PreviewState>({ url: null, canGoBack: false, loading: true, error: null });
  const { instance, url } = result;
  const command = useCallback((cmd: Extract<PreviewCommand, { kind: 'show' }> | { kind: 'open' | 'reload' | 'clear' }) =>
    window.canvas!.projectRunPreview(instance, root, cmd), [root, instance]);
  usePreviewPlacement(frame, covered, command, setState);
  useEffect(() => {
    let live = true;
    const off = window.canvas!.onRunPreview(instance, s => { if (live) setState(s); });
    void command({ kind: 'open' }).then(s => { if (live) setState(s); }, (e: Error) => {
      if (live) setState(s => ({ ...s, loading: false, error: e.message }));
    });
    return () => { live = false; off(); void command({ kind: 'clear' }).catch(() => {}); };
  }, [command, url, instance]);
  // An explicit local address can exist in the config before its server starts listening.
  const attempts = useRef(0);
  const reload = useCallback(() => {
    void command({ kind: 'reload' }).then(setState, (e: Error) => setState(s => ({ ...s, error: e.message })));
  }, [command]);
  useEffect(() => {
    if (result.status !== 'running' || state.error !== 'ERR_CONNECTION_REFUSED' || attempts.current >= 8) return;
    const timer = setTimeout(() => { attempts.current++; reload(); }, Math.min(250 * 2 ** attempts.current, 3000));
    return () => clearTimeout(timer);
  }, [state, result.status, reload]);
  const failure = state.error && loadFailure(state.error, url ?? null);
  return <div className="pv-frame" ref={frame} aria-label={`${result.target.name} web preview`}>
    {failure ? <div className="pv-failure" role="status"><strong>{failure.title}</strong><p>{failure.detail}</p>
      <button type="button" onClick={reload}>Retry preview</button></div> : state.loading && <span className="pv-note">Opening page…</span>}
  </div>;
}
