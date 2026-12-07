// What a design node draws: a component from its description, painted with its frame's tokens,
// or the part of a screenshot it names. Nothing here asks a provider; it is local markup.
import type { CSSProperties } from 'react';
import type { Crop, StyleTokens, UiSpec } from '../../../shared/mindBoards.ts';

const FONTS: Record<StyleTokens['font'], string> = {
  sans: 'var(--font-sans)',
  serif: "'Iowan Old Style', 'Charter', Georgia, serif",
  mono: 'var(--font-mono)',
  rounded: "ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif",
};
const SHADOWS: Record<StyleTokens['shadow'], string> = {
  none: 'none',
  soft: '0 1px 2px rgb(0 0 0 / 10%), 0 4px 14px rgb(0 0 0 / 10%)',
  strong: '0 2px 4px rgb(0 0 0 / 14%), 0 10px 28px rgb(0 0 0 / 18%)',
};
const DENSITY: Record<StyleTokens['density'], number> = { compact: 0.75, regular: 1, roomy: 1.3 };

/** A frame's tokens as the custom properties its components read; unset ones fall back to the app's theme. */
export function styleVars(s: Partial<StyleTokens> | undefined): CSSProperties {
  if (!s) return {};
  const v: Record<string, string> = {};
  if (s.canvas) v['--dc-canvas'] = s.canvas;
  if (s.surface) v['--dc-surface'] = s.surface;
  if (s.text) v['--dc-text'] = s.text;
  if (s.muted) v['--dc-muted'] = s.muted;
  if (s.accent) v['--dc-accent'] = s.accent;
  if (s.onAccent) v['--dc-on-accent'] = s.onAccent;
  if (s.border) v['--dc-border'] = s.border;
  if (s.radius !== undefined) v['--dc-radius'] = s.radius + 'px';
  if (s.font) v['--dc-font'] = FONTS[s.font];
  if (s.shadow) v['--dc-shadow'] = SHADOWS[s.shadow];
  if (s.density) v['--dc-pad'] = String(DENSITY[s.density]);
  return v as CSSProperties;
}

const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map(w => [...w][0]!.toUpperCase()).join('') || '?';

export function ComponentView({ ui }: { ui: UiSpec }) {
  const state = ui.state ?? 'default';
  const cls = `dc dc-${ui.type} is-${ui.tone ?? 'primary'} is-${state}`;
  const label = ui.label ?? '';
  const on = (ui.value ?? 0) > 0 || state === 'selected';
  const items = ui.items ?? [];
  const selected = Math.round(ui.value ?? 0);
  switch (ui.type) {
    case 'button': return <span className={cls}>{label || 'Button'}</span>;
    case 'input': return <span className={cls}>{label && <small>{label}</small>}<span className="dc-field">{ui.detail ?? ''}</span></span>;
    case 'toggle': return <span className={cls + (on ? ' is-on' : '')}><i className="dc-track"><i /></i>{label}</span>;
    case 'checkbox': return <span className={cls + (on ? ' is-on' : '')}><i className="dc-box">{on ? '✓' : ''}</i>{label}</span>;
    case 'chip': return <span className={cls + (on ? ' is-on' : '')}>{label || 'Chip'}</span>;
    case 'badge': return <span className={cls}>{label || 'Badge'}</span>;
    case 'card': return <span className={cls}><b>{label}</b>{ui.detail && <span>{ui.detail}</span>}
      {items.length > 0 && <span className="dc-meta">{items.map((t, i) => <em key={i}>{t}</em>)}</span>}</span>;
    case 'list': return <span className={cls}>{(items.length ? items : [label || 'Item']).map((t, i) =>
      <span key={i} className={'dc-row' + (i === selected && ui.value !== undefined ? ' is-on' : '')}>{t}</span>)}</span>;
    case 'tabs': return <span className={cls}>{(items.length ? items : [label || 'Tab']).map((t, i) =>
      <span key={i} className={'dc-tab' + (i === selected ? ' is-on' : '')}>{t}</span>)}</span>;
    case 'heading': return <span className={cls}><b>{label}</b>{ui.detail && <span>{ui.detail}</span>}</span>;
    case 'text': return <span className={cls}>{ui.detail ?? label}</span>;
    case 'progress': return <span className={cls}>{label && <small>{label}</small>}<i className="dc-bar"><i style={{ width: `${ui.value ?? 0}%` }} /></i></span>;
    case 'avatar': return <span className={cls}>{initials(label)}</span>;
    case 'toolbar': return <span className={cls}><b>{label}</b>{items.map((t, i) => <span key={i} className="dc-tool">{t}</span>)}</span>;
  }
}

/** A region of an image, scaled into the node; the node keeps the region's ratio. */
export function CropView({ src, crop, alt }: { src: string; crop: Crop; alt: string }) {
  return <span className="mb-crop"><img src={src} alt={alt} draggable={false} loading="lazy" style={{
    width: `${100 / crop.w}%`, height: `${100 / crop.h}%`, left: `${-100 * crop.x / crop.w}%`, top: `${-100 * crop.y / crop.h}%`,
  }} /></span>;
}
