// A widget's frame (docs/widget-kit.md, "Shell anatomy"): an optional header (icon, title, a line
// under it, and at the right either the live mark or when it was made), the body, an optional
// footer line. On the stage the stage card is the frame, so the shell draws no surface there.
import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';

export type Place = 'chat' | 'stage' | 'ghost' | 'note';

const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export function Shell({ place, title, sub, icon, live, asOf, footer, actions, label, children, ...rest }: {
  place: Place; title?: string | null; sub?: ReactNode; icon?: IconName; live?: boolean; asOf?: number;
  footer?: ReactNode; actions?: ReactNode; label?: string; children?: ReactNode;
} & Record<`data-${string}`, string | undefined>) {
  const head = title || actions;
  return (
    <article className={`wk-shell is-${place}`} aria-label={label ?? title ?? 'Widget'} {...rest}>
      {head && (
        <header className="wk-head">
          {icon && <Icon name={icon} />}
          <div className="wk-heading">
            {title && <h3 className="wk-title">{title}</h3>}
            {sub && <p className="wk-sub">{sub}</p>}
          </div>
          {live ? <span className="wk-live" title="Updates as the canvas changes"><span className="wk-dot is-ok" aria-hidden="true" />Live</span>
            : asOf ? <time className="wk-asof" dateTime={new Date(asOf).toISOString()}>{time(asOf)}</time> : null}
          {actions}
        </header>
      )}
      <div className="wk-body">{children}</div>
      {footer && <footer className="wk-foot">{footer}</footer>}
    </article>
  );
}

/** A block's own small heading. */
export const BlockTitle = ({ children }: { children: ReactNode }) => <h4 className="wk-btitle">{children}</h4>;
