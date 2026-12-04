// Plain Chromium fixture. The app's real zone, camera, Run and tile flow surround
// an iframe standing in for the clipped native guest. No Electron profile or board data.
import { useLayoutEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Zone } from '../../web/src/components/Zone.tsx';
import { usePanZoom } from '../../web/src/canvas/usePanZoom.ts';
import { RunBoard, useRunBoard } from '../../web/src/projectRun/runBoard.tsx';
import { projectRunGesture } from '../../electron/projectRunGesture.ts';
import type { CanvasBridge, PreviewState } from '../../shared/bridge.ts';
import type { ProjectRunState } from '../../shared/projectRun.ts';
import '../../web/src/theme.css';
import '../../web/src/app.css';
import '../../web/src/chat/chat.css';
import '../../web/src/board/board.css';
import '../../web/src/sidePanel.css';
import '../../web/src/projectRun/projectRun.css';
import '../../web/src/motion.css';

const phone = location.search === '?phone';
const target = { type: 'web', command: 'npm run dev', name: phone ? 'Trail log' : 'Build history', id: phone ? 'trail' : 'builds' } as const;
const url = location.origin + (phone ? '/trail' : '/builds');
const model: ProjectRunState = { setup: { revision: 'a'.repeat(64), targets: [target], text: null }, results: [], selected: null, output: '' };
let push: ((s: ProjectRunState) => void) | undefined;
let change: ((s: PreviewState) => void) | undefined;
let guest: HTMLIFrameElement | undefined;
const status: PreviewState = { url, loading: false, error: null, canGoBack: false };
let invite: ((g: {src: string; partition: string}) => void) | undefined;
// A normal browser has no Electron element. Substitute only the guest, inside the
// real movable document. Chromium still performs transforms, clipping and hit tests.
const create = document.createElement.bind(document);
document.createElement = ((name: string, options?: ElementCreationOptions) => {
  if (name !== 'webview') return create(name, options);
  guest = create('iframe');
  guest.title = 'Fixture page';
  const page = guest;
  Object.assign(page, {
    setAudioMuted(muted: boolean) { page.dataset.muted = String(muted); },
    async send(channel: string, gesture: number | null) {
      page.contentWindow?.postMessage({ channel, gesture }, location.origin);
    },
  });
  page.addEventListener('load', () => page.dispatchEvent(new Event('dom-ready')));
  return guest;
}) as typeof document.createElement;
const trusted = projectRunGesture();
window.canvas = {
  projectRunWatch: async () => push?.({ ...model }),
  onProjectRun: (_root, cb) => { push = cb; return () => { push = undefined; }; },
  projectRunAction: async (root, op) => {
    if (!trusted(root, op)) throw new Error('Owner click required');
    model.selected = target.id;
    model.results = [{ instance: target.id, target, url, status: 'running', listener: { sameProject: true, port: Number(location.port) } }];
    push?.({ ...model });
  },
  onRunPreview: (_id, cb) => { change = cb; return () => { change = undefined; }; },
  onRunGuest: (_id, cb) => { invite = cb; return () => { invite = undefined; }; },
  projectRunPreview: async (_id, _root, cmd) => {
    if (cmd.kind === 'open') invite?.({src: url, partition: 'fixture'});
    else if (cmd.kind === 'clear') guest = undefined;
    else if (cmd.kind === 'reload') guest?.contentWindow?.location.reload();
    else if (cmd.kind === 'visible') document.body.dataset.guestActive = String(cmd.visible);
    return { ...status };
  },
  openExternal: async address => { document.body.dataset.opened = address; },
} as Partial<CanvasBridge> as CanvasBridge;
window.addEventListener('message', e => {
  if (e.source === guest?.contentWindow && (e.data === 'phone' || e.data === 'desktop')) {
    status.device = e.data; change?.({ ...status });
    window.dispatchEvent(new Event('resize'));
  }
});

function Board() {
  const ws = useRef<HTMLElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const view = usePanZoom(ws);
  const run = useRunBoard(view);
  useLayoutEffect(() => view.watch(t => { board.current!.style.transform = `translate(${t.x}px,${t.y}px) scale(${t.k})`; }), [view.watch]);
  return <main className="workspace" ref={ws}><div className="board" ref={board}><RunBoard.Provider value={run.context}>
    <Zone at={{ x: 26, y: 24 }} projectFolder="/fixture" zone={{ id:'fixture', kind:'folder', name:'Preview fixture', folder:'fixture',size:{width:600,minHeight:150} }}
      sessions={[]} selectedId={null} now={0} onSelect={() => {}} boardItems={run.zoneItems.get('fixture')} />
  </RunBoard.Provider></div></main>;
}
createRoot(document.querySelector('#root')!).render(<Board/>);
