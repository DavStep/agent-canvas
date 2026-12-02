import { Dropdown } from '../components/Dropdown.tsx';
// The widget kit's gallery (npm run widgets; docs/widget-kit.md): every fixture in the chat at two
// widths and on the stage, with Replay (play the arrival again) and Change values (bound and literal
// figures move, rows reorder). A development page only: the app's build does not include it.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/geist-mono/400.css';
import '../theme.css';
import '../app.css';
import '../voice/voice.css';
import './widgets.css';
import '../micro/micro.css';
import '../motion.css';
import './gallery.css';
import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Widget } from '../../../shared/widgets/schema.ts';
import type { UsagePeriod } from '../../../shared/usage.ts';
import { WidgetCard, WidgetDataProvider, type WidgetData } from './Widget.tsx';
import { forgetArrivals } from './kit/motion.ts';
import { FIXTURE_LAYOUT, FIXTURE_NOW, FIXTURE_WIDGETS, fixtureUsage } from './fixtures.ts';
import { factor, snapshotFor, vary } from './galleryData.ts';

const WIDTHS = [
  { key: 'chat-420', label: 'Chat 420', place: 'chat', width: 420 },
  { key: 'chat-640', label: 'Chat 640', place: 'chat', width: 640 },
  { key: 'stage', label: 'Stage 300', place: 'stage', width: 300 },
] as const;

function Gallery() {
  const [round, setRound] = useState(0);
  const [play, setPlay] = useState(0);
  const [at, setAt] = useState(FIXTURE_NOW);
  // Drawn complete at first: older than the arrival window, whatever the fixtures' clock says.
  const [opened] = useState(() => Date.now() - 60_000);
  const [only, setOnly] = useState<string>(() => new URLSearchParams(location.search).get('only') ?? '');
  const data = useMemo<WidgetData>(() => ({
    snapshot: snapshotFor(round), layout: FIXTURE_LAYOUT, now: FIXTURE_NOW, ask: (t) => console.info('ask:', t),
    usageFor: (p: UsagePeriod) => {
      const u = fixtureUsage(p);
      return round === 0 ? u : { ...u, days: u.days.map((d, i) => ({ ...d, work: Math.round(d.work * factor(round, i)) })) } as typeof u;
    },
  }), [round]);
  const replay = () => { forgetArrivals(); setAt(Date.now()); setPlay((p) => p + 1); };
  const shown = FIXTURE_WIDGETS.filter((f) => !only || f.key === only);

  return (
    <WidgetDataProvider value={data}>
      <header className="wg-bar">
        <h1>Widget kit</h1>
        <button type="button" className="wk-btn" onClick={replay}>Replay arrival</button>
        <button type="button" className="wk-btn" onClick={() => setRound((r) => r + 1)}>Change values</button>
        <Dropdown label="Widget" value={only} onChange={setOnly}
          options={[{ id: '', label: 'Every widget' }, ...FIXTURE_WIDGETS.map(f => ({ id: f.key, label: f.key }))]} />
        <span className="wg-round" data-testid="round">Round {round}</span>
      </header>
      <main className="wg-list">
        {shown.map((f) => (
          <section key={f.key} className="wg-item" data-fixture={f.key}>
            <h2>{f.label} <code>{f.key}</code></h2>
            <div className="wg-row">
              {WIDTHS.map((col) => {
                const widget: Widget = { ...f.widget, id: `${f.widget.id}-${col.key}-${play}`, at: play ? at : opened, blocks: f.widget.blocks.map((b) => vary(b, round)) };
                return (
                  <div key={`${col.key}-${play}`} className={`wg-col is-${col.place}`} style={{ width: col.width }} data-col={col.key}>
                    <span className="wg-label">{col.label}</span>
                    {col.place === 'stage'
                      ? <div className="stage-card"><WidgetCard widget={widget} place="stage" /></div>
                      : <WidgetCard widget={widget} place="chat" />}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </main>
    </WidgetDataProvider>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Gallery /></StrictMode>);
