// How the kit writes numbers (docs/widget-kit.md, "Look"): one format per kind, always with
// tabular figures in CSS, never NaN.
export type ValueKind = 'number' | 'compact' | 'percent' | 'money' | 'tokens' | 'duration';

const LOCALE = 'en-US';
const plain = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });
const cents = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dollars = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** A value as the kit shows it. `unit` follows the number ("%" without a space). */
export function formatValue(n: number, kind: ValueKind = 'number', unit?: string): string {
  if (!Number.isFinite(n)) return '–';
  let out: string;
  switch (kind) {
    case 'compact': out = compact.format(n); break;
    case 'percent': out = `${plain.format(Math.round(n * 10) / 10)}%`; break;
    case 'money': out = Math.abs(n) >= 1000 ? dollars.format(n) : cents.format(n); break;
    case 'tokens': out = `${compact.format(n)} tokens`; break;
    case 'duration': out = duration(n); break;
    default: out = plain.format(n);
  }
  if (!unit) return out;
  return unit === '%' ? `${out}%` : `${out} ${unit}`;
}
