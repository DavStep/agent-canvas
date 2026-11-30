// A session's browser while its agent drives it (shared/browser.ts): the page as a picture, where
// the agent clicked, what it is doing, and the owner's Stop. The picture is an <img> and the marks
// over it are plain boxes placed by fractions. Everything the driven page says (its address, its
// title, an action's words, what it asks) is drawn as text and never as markup, never opened, and
// never put in a frame.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { browserDriving, browserStatus, type BrowserAction, type BrowserView } from '../../../shared/browser.ts';
import { browserBridge, useBrowserFrames, useBrowserView } from './store.ts';

/** The page's size until a frame or the view says otherwise (the driver's default page). */
const DEFAULT_SIZE = { width: 1280, height: 800 };
/** A second press this soon after Stop is the same double press, not a wish to let the agent back in. */
const STOP_GUARD_MS = 700;

/** The agent's name in "… is driving this browser". */
export function driverName(provider: 'claude' | 'codex' | 'acp' | undefined, acpName?: string | null): string {
  if (provider === 'claude') return 'Claude';
  if (provider === 'codex') return 'Codex';
  return (provider === 'acp' && acpName?.trim()) || 'The agent';
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const fraction = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : null);
const percent = (n: number): string => `${Math.round(n * 10000) / 100}%`;

/** A page's address as shown: its host, and its path apart so the path gives way first. An
    address with no host (about:blank, a data: page) is shown as written. */
export function addressParts(url: string): { host: string; path: string } {
  try {
    const u = new URL(url);
    if (u.host) {
      // A long host keeps its end: the site's own name is the last part of it.
      const host = u.host.length > 48 ? `…${u.host.slice(-47)}` : u.host;
      return { host, path: u.pathname === '/' ? '' : u.pathname };
    }
  } catch { /* Not an address: shown as written. */ }
  return { host: '', path: url };
}

const megabytes = (bytes: number): number => Math.max(0, Math.round(bytes / 1_000_000));

/** "Downloading the browser (first use): 43 of 106 MB". */
export function downloadText(download: BrowserView['download']): string {
  const lead = 'Downloading the browser (first use)';
  if (!download || !Number.isFinite(download.received)) return lead;
  if (!Number.isFinite(download.total) || download.total <= 0) return `${lead}: ${megabytes(download.received)} MB`;
  return `${lead}: ${megabytes(Math.min(download.received, download.total))} of ${megabytes(download.total)} MB`;
}

/** What is driven, in words: the page's address, or which Agent canvas. */
function Where({ view }: { view: BrowserView }) {
  if (view.target === 'app') {
    const version = view.app?.version ? ` ${clip(view.app.version, 24)}` : '';
    const build = view.app ? `${view.app.build} build, ` : '';
    return <span className="ab-where">{`Agent canvas${version} (${build}separate instance)`}</span>;
  }
  if (!view.url) return <span className="ab-where" />;
  const { host, path } = addressParts(view.url);
  // The path is cut in its middle: its start gives way, its last part stays.
  const shown = path.length > 160 ? `${path.slice(0, 80)}…${path.slice(-79)}` : path;
  const tail = shown.length > 18 ? shown.slice(-10) : '';
  const head = tail ? shown.slice(0, -10) : shown;
  return (
    <span className="ab-where" title={clip(view.url, 2048)}>
      {host && <span className="ab-host">{host}</span>}
      {head && <span className="ab-path">{head}</span>}
      {tail && <span className="ab-path-end">{tail}</span>}
    </span>
  );
}

const STATE_WORD: Record<BrowserAction['status'], string> = { running: 'running', done: 'done', failed: 'failed' };

function StateIcon({ status }: { status: BrowserAction['status'] }) {
  const path = status === 'done' ? 'm4 8.5 2.5 2.5L12 5.5' : status === 'failed' ? 'm5 5 6 6M11 5l-6 6' : 'M4.5 8h.01M8 8h.01M11.5 8h.01';
  return <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d={path} /></svg>;
}

function Caption({ view, failed }: { view: BrowserView; failed: string | null }) {
  if (failed) return <p className="ab-note is-error" role="alert">{failed}</p>;
  switch (view.phase) {
    case 'downloading': {
      const d = view.download;
      const total = d && Number.isFinite(d.total) && d.total > 0 ? d.total : 0;
      const done = total && d ? Math.max(0, Math.min(1, d.received / total)) : 0;
      return <>
        {total > 0 && <span className="ab-progress" role="progressbar" aria-label="Downloading the browser" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(done * 100)} style={{ '--ab-done': done } as CSSProperties}><i /></span>}
        <p className="ab-note">{downloadText(d)}</p>
      </>;
    }
    case 'starting':
      return <p className="ab-note">Starting…</p>;
    case 'asking':
      return <>
        {view.asking && <p className="ab-asking">{clip(view.asking, 400)}</p>}
        <p className="ab-note">Answer in the chat</p>
      </>;
    case 'stopped':
      return <p className="ab-note">You stopped the browser. The agent's calls are refused until you let it use the browser again.</p>;
    default:
      if (!view.action) return <p className="ab-note">{view.phase === 'closed' ? '' : 'Nothing done yet'}</p>;
      return <>
        <p className="ab-label">{clip(view.action.label, 300)}</p>
        <span className={`ab-state is-${view.action.status}`}><StateIcon status={view.action.status} />{STATE_WORD[view.action.status] ?? ''}</span>
      </>;
  }
}

export interface AgentBrowserProps {
  sessionId: string;
  /** The session's agent, as in "Claude is driving this browser". */
  who: string;
  /** Whether frames are watched (default: while the view is drawn). */
  watching?: boolean;
}

export function AgentBrowser({ sessionId, who, watching = true }: AgentBrowserProps) {
  const view = useBrowserView(sessionId);
  const frame = useBrowserFrames(sessionId, watching && view !== null);
  const [failed, setFailed] = useState<string | null>(null);
  const stoppedAt = useRef(Number.NEGATIVE_INFINITY);
  const focusAllow = useRef(false);
  const allowButton = useRef<HTMLButtonElement>(null);
  const phase = view?.phase ?? null;
  useEffect(() => {
    // Stop pressed from the keyboard: the button that takes its place keeps the focus.
    if (phase === 'stopped' && focusAllow.current) allowButton.current?.focus({ preventScroll: true });
    focusAllow.current = false;
    setFailed(null);
  }, [phase]);

  if (!view) {
    return (
      <section className="ab" data-testid="agent-browser" data-phase="closed" aria-label="Agent browser">
        <div className="ab-bar"><p className="ab-status" role="status" data-testid="agent-browser-status"><i className="ab-dot" aria-hidden="true" />No browser open</p></div>
        <div className="ab-stage" />
        <div className="ab-caption" data-testid="agent-browser-caption" aria-live="off" />
      </section>
    );
  }

  const report = (what: string) => (err: unknown) => {
    const why = (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
    setFailed(clip(`${what}: ${why}`, 300));
  };
  const stop = (from: HTMLElement) => {
    stoppedAt.current = performance.now();
    focusAllow.current = document.activeElement === from;
    setFailed(null);
    browserBridge()?.stop(sessionId).catch(report('The browser could not be stopped'));
  };
  const allow = () => {
    if (performance.now() - stoppedAt.current < STOP_GUARD_MS) return;
    setFailed(null);
    browserBridge()?.allow(sessionId).catch(report('That did not work'));
  };

  const size = frame ?? view.viewport ?? DEFAULT_SIZE;
  const width = size.width >= 1 ? size.width : DEFAULT_SIZE.width;
  const height = size.height >= 1 ? size.height : DEFAULT_SIZE.height;
  // The marks show what the agent is doing now. A recorded picture already carries the driver's own.
  const action = view.phase === 'driving' && !view.recording && frame ? view.action : null;
  const px = fraction(action?.point?.x);
  const py = fraction(action?.point?.y);
  const box = action?.box;
  const bx = fraction(box?.x), by = fraction(box?.y), bw = fraction(box?.w), bh = fraction(box?.h);
  const what = view.target === 'app' ? 'the separate Agent canvas' : 'the page';
  const alt = `Live picture of ${what} ${who} has open${view.title ? `: ${clip(view.title, 120)}` : ''}`;

  return (
    <section className="ab" data-testid="agent-browser" data-phase={view.phase} data-target={view.target ?? undefined} aria-label="Agent browser">
      <div className="ab-bar">
        <p className="ab-status" role="status" data-testid="agent-browser-status"><i className="ab-dot" aria-hidden="true" />{browserStatus(view, who)}</p>
        {(browserDriving(view) || view.phase === 'idle') && <button type="button" className="ab-btn" data-testid="agent-browser-stop"
          title="Close the browser and refuse the agent's calls" onClick={e => stop(e.currentTarget)}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect width="10" height="10" rx="2" /></svg>Stop
        </button>}
        {view.phase === 'stopped' && <button type="button" ref={allowButton} className="ab-btn" data-testid="agent-browser-allow" onClick={allow}>Let the agent use it again</button>}
        <div className="ab-facts">
          <Where view={view} />
          {view.recording && <span className="ab-rec" data-testid="agent-browser-recording"><i aria-hidden="true" />Recording</span>}
        </div>
      </div>
      <div className="ab-stage">
        <div className="ab-shot" style={{ '--ab-w': width, '--ab-h': height } as CSSProperties}>
          {frame
            ? <img data-testid="agent-browser-frame" src={frame.url} alt={alt} draggable={false} decoding="async" />
            : <p className="ab-empty">Nothing to show yet</p>}
          {bx !== null && by !== null && bw !== null && bh !== null && bw > 0 && bh > 0 && <span className="ab-box" data-testid="agent-browser-box" aria-hidden="true"
            style={{ left: percent(bx), top: percent(by), width: percent(Math.min(bw, 1 - bx)), height: percent(Math.min(bh, 1 - by)) }} />}
          {action && px !== null && py !== null && <span key={action.id} className="ab-point" data-testid="agent-browser-point" aria-hidden="true"
            style={{ left: percent(px), top: percent(py) }} />}
        </div>
      </div>
      <div className="ab-caption" data-testid="agent-browser-caption" aria-live="off"><Caption view={view} failed={failed} /></div>
    </section>
  );
}
