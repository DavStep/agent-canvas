// A number of the kit: formatted, in tabular figures, counting to its value on arrival and to
// each new value after (useTween).
import { formatValue, type ValueKind } from './format.ts';
import { useTween } from './motion.ts';

export function Num({ value, kind, unit, animate, className }: { value: number; kind?: ValueKind; unit?: string; animate: boolean; className?: string }) {
  const t = useTween<HTMLSpanElement>(value, (n) => formatValue(kind === 'number' || kind === undefined ? roundLike(n, value) : n, kind, unit), { animate });
  return <span ref={t.ref} className={className ? `wk-num ${className}` : 'wk-num'}>{t.text}</span>;
}

/** While counting, a whole number stays whole. */
const roundLike = (n: number, target: number) => (Number.isInteger(target) ? Math.round(n) : n);

/** A figure written as text ("11", "$24.10", "87%", "3.4K"): its number counts, its prefix,
    suffix and decimals stay. Text with no single number in it is shown as it is. */
export function NumText({ text, animate, className }: { text: string; animate: boolean; className?: string }) {
  const shown = text.trim();
  const m = /^([^\d-]*)(-?\d[\d,]*(?:\.\d+)?)([^\d]*)$/.exec(shown);
  const parts = m ? figure(m[1]!, m[2]!, m[3]!) : null;
  // Only a figure that writes itself back exactly counts ("#0042", "007", "1,2,3" stay as written).
  if (!parts || parts.fmt(parts.value) !== shown) return <span className={className ? `wk-num ${className}` : 'wk-num'} title={text}>{text}</span>;
  return <NumParts {...parts} text={shown} animate={animate} className={className} />;
}

function figure(prefix: string, digits: string, suffix: string) {
  const value = Number(digits.replace(/,/g, ''));
  const decimals = digits.includes('.') ? digits.split('.')[1]!.length : 0;
  const grouped = digits.includes(',');
  const fmt = (n: number) => prefix + (grouped ? n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : n.toFixed(decimals)) + suffix;
  return { value, fmt, shape: `${prefix}|${suffix}|${decimals}|${grouped}` };
}

function NumParts({ value, fmt, shape, text, animate, className }: { value: number; fmt: (n: number) => string; shape: string; text: string; animate: boolean; className?: string }) {
  const t = useTween<HTMLSpanElement>(value, fmt, { animate, shape });
  return <span ref={t.ref} className={className ? `wk-num ${className}` : 'wk-num'} title={text}>{t.text}</span>;
}
