// The pieces every Settings section is built from: a titled group, its rounded card (the account
// panels' surface), and uniform rows inside it, split by thin dividers.
import type { ReactNode } from 'react';

/** One setting: its name and a line about it on the left, the control on the right. */
export function Row({ id, name, hint, className, children }: { id?: string; name: ReactNode; hint?: ReactNode; className?: string; children?: ReactNode }) {
  return (
    <div className={`pf-setting${className ? ` ${className}` : ''}`}>
      <div className="pf-setting-text">
        <span className="pf-setting-name" id={id}>{name}</span>
        {hint !== undefined && hint !== null && hint !== '' && <span className="pf-quiet">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

/** A group of rows in one card, with an optional title and a line about it above. */
export function Group({ title, hint, label, titleId, className, children }: {
  title?: string; hint?: ReactNode; label?: string; titleId?: string; className?: string; children: ReactNode;
}) {
  return (
    <section className={`pf-group${className ? ` ${className}` : ''}`} aria-label={label ?? (titleId ? undefined : title)} aria-labelledby={label ? undefined : titleId}>
      {title && <h4 className="pf-group-title" id={titleId}>{title}</h4>}
      {hint && <p className="pf-quiet pf-group-hint">{hint}</p>}
      <div className="pf-card"><div className="pf-card-in">{children}</div></div>
    </section>
  );
}

export function Switch({ labelledBy, on, disabled, onChange }: { labelledBy: string; on: boolean; disabled?: boolean; onChange(on: boolean): void }) {
  return (
    <button type="button" role="switch" className={`pf-switch${on ? ' is-on' : ''}`} aria-checked={on} aria-labelledby={labelledBy}
      disabled={disabled} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}
