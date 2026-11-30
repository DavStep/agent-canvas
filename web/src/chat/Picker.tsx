import type { ReactNode } from 'react';

function Chevron() {
  return <svg className="i" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" /></svg>;
}

/** A quiet button-look over a native select, so the menu is the system's own. */
export function Picker({ label, value, options, onChange, disabled, push, icon, title, note }: {
  label: string; value: string; options: { id: string; label: string }[]; onChange(v: string): void; disabled: boolean; push?: boolean;
  /** Drawn before the current choice, to say what the menu picks (the thinking level). */
  icon?: ReactNode;
  title?: string;
  /** A quiet word after the current choice, when it is not in force yet ("next turn"). */
  note?: string;
}) {
  const current = options.find((o) => o.id === value)?.label ?? (value || label);
  return (
    <span className={`picker${push ? ' push' : ''}${disabled ? ' is-disabled' : ''}`} title={title ?? label}>
      {icon}{current}{note && <span className="picker-note" data-testid="picker-note">{note}</span>}<Chevron />
      <select aria-label={label} aria-description={note ? `${note}. ${title ?? ''}`.trim() : undefined} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </span>
  );
}
