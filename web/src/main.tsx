import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/geist-mono/400.css';
import '@fontsource/geist-mono/500.css';
import './theme.css';
import './app.css';
import './chat/chat.css';
import './chat/tableCards.css';
import './overlays.css';
import './agent/agent.css';
import './explorer/explorer.css';
import './board/board.css';
import './notes/appearance.css';
import './notes/notes.css';
import './profile/usage.css';
import './knowledge/knowledge.css';
import './workflows/workflows.css';
import './threads/threads.css';
import './links/links.css';
import './voice/voice.css';
import './components/update.css';
import './agui/agui.css';
import './widgets/widgets.css';
import './artifacts/artifacts.css';
import './browser/browser.css';
import './components/boardShell.css';
import './sidePanel.css';
import './schedule/schedule.css';
import './safety/safety.css';
import './micro/micro.css';
import './plans/plans.css';
import './motion.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installWindowMotion } from './windowMotion.ts';
import { App } from './App.tsx';

// The desktop sidebar reserves space for the native window controls.
if (window.canvas) document.documentElement.classList.add('desktop');

const stopWindowMotion = installWindowMotion();
if (import.meta.hot) import.meta.hot.dispose(stopWindowMotion);

const search = new URLSearchParams(window.location.search);
// The hidden page the main process draws design boards on for screenshots (electron/design.ts).
const designRender = search.has('design-render');
const root = designRender ? null : createRoot(document.getElementById('root')!);

if (designRender) {
  void import('./mindBoards/DesignRender.tsx').then(({ installDesignRender }) => installDesignRender(document.getElementById('root')!));
// The creature contact sheet is a dev tool; the production build leaves it out.
} else if (import.meta.env.DEV && search.has('sheet')) {
  void import('./creature/Sheet.tsx').then(({ Sheet }) => root!.render(<StrictMode><Sheet /></StrictMode>));
} else {
  root!.render(<StrictMode><App /></StrictMode>);
}
