import { ProviderGlyph } from '../micro/MatrixGlyph.tsx';
import { useLayoutEffect, useRef } from 'react';
import { parseBackendKey, providerOf, type BackendKey } from '../../../shared/agentConnection.ts';
import type { BackendMenu } from './BackendPicker.tsx';
import { BoardGlobe } from './BoardGlobe.tsx';
import { mountRequestOrbit } from './requestOrbit.ts';
import { RING_SPAN } from '../../../shared/planet.ts';

// Copy the two already-painted faces for the handover. Both copies leave with the
// animation, including when a second pick interrupts it. The rings stay in place.
function swapFaces(button: HTMLButtonElement, staysInOrbit: boolean) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const host = button.closest<HTMLElement>('.agent-travel');
  const planet = host?.querySelector<HTMLCanvasElement>('.agent-btn .agent-idle-globe');
  const moon = button.querySelector('canvas');
  if (!host || !planet?.width || !moon?.width) return;
  host.querySelectorAll('.backend-transfer').forEach(el => el.remove());
  const centre = host.querySelector('.agent-btn')!.getBoundingClientRect();
  const b = button.getBoundingClientRect();
  for (const [src, incoming] of [[moon, true], [planet, false]] as const) {
    const copy = document.createElement('canvas');
    const width = incoming ? src.width : Math.round(src.width / RING_SPAN);
    copy.width = copy.height = width;
    const edge = (src.width - width) / 2;
    copy.getContext('2d')?.drawImage(src, edge, edge, width, width, 0, 0, width, width);
    copy.className = 'backend-transfer' + (incoming ? ' incoming' : '');
    if (!incoming && staysInOrbit) copy.style.setProperty('--swap-end-opacity', '1');
    copy.setAttribute('aria-hidden', 'true');
    copy.style.setProperty('--swap-x', b.x + b.width / 2 - centre.x - centre.width / 2 + 'px');
    copy.style.setProperty('--swap-y', b.y + b.height / 2 - centre.y - centre.height / 2 + 'px');
    host.append(copy);
    const animation = copy.getAnimations()[0];
    if (animation) void animation.finished.catch(() => {}).then(() => copy.remove());
    else copy.remove();
  }
}

const providerOfKey = (key: BackendKey) => providerOf(parseBackendKey(key)?.connection ?? 'claude-login');

export function BackendMoons({ menu, open }: { menu: BackendMenu; open(c: BackendKey): void }) {
  const host = useRef<HTMLDivElement>(null);
  const orbit = useRef<ReturnType<typeof mountRequestOrbit>>(null);
  const working = Object.keys(menu.chats).filter(c => c !== menu.selected && menu.chats[c]?.state === 'working');
  const occupied = working.length > 0;
  // Preserve surviving moons' berths when another backend takes the planet.
  const departing = useRef<BackendKey | undefined>(undefined);
  const slots = useRef(new Map<BackendKey, number>());
  const signature = working.join(',');
  useLayoutEffect(() => {
    if (!host.current) return;
    const field = mountRequestOrbit(host.current);
    orbit.current = field;
    return () => { field.dispose(); orbit.current = null; };
  }, [occupied]);
  useLayoutEffect(() => {
    const map = slots.current;
    for (const c of map.keys()) if (!working.includes(c)) map.delete(c);
    for (const c of working) {
      if (!map.has(c)) map.set(c, [0,1,2,3].find(n => ![...map.values()].includes(n))!);
      const el = host.current?.querySelector<HTMLElement>(`[data-backend="${c}"]`);
      if (el) el.dataset.slot = String(map.get(c));
    }
    orbit.current?.refresh();
  }, [signature]);
  if (!occupied) return null;
  return <div className="request-orbit" ref={host}>{working.map(c => <button key={c} className="request-moon" type="button"
    data-backend={c} data-provider={providerOfKey(c)} data-handoff={departing.current === c || undefined} aria-label={menu.label(c)+', Working'} onClick={e => {
      const previous = menu.selected;
      const berth = slots.current.get(c);
      departing.current = previous && menu.chats[previous]?.state === 'working' ? previous : undefined;
      if (departing.current && berth !== undefined) slots.current.set(departing.current, berth);
      swapFaces(e.currentTarget, !!departing.current);
      open(c);
    }}><span className="request-planet"><BoardGlobe fixedDetail /></span>
    <span className="request-caption" aria-hidden="true"><strong><ProviderGlyph provider={providerOfKey(c)} />{menu.label(c)}</strong><small>Working</small></span>
  </button>)}</div>;
}
