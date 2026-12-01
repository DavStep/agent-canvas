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
  const m = /^([^\d-]*)(-?\d[\d,]*(?:\.\d+)?)([^\d]*)$/.exec(text.trim());
  if (!m) return <span className={className ? `wk-num ${className}` : 'wk-num'}>{text}</span>;
  return <NumParts prefix={m[1]!} digits={m[2]!} suffix={m[3]!} animate={animate} className={className} />;
}

function NumParts({ prefix, digits, suffix, animate, className }: { prefix: string; digits: string; suffix: string; animate: boolean; className?: string }) {
  const value = Number(digits.replace(/,/g, ''));
  const decimals = digits.includes('.') ? digits.split('.')[1]!.length : 0;
  const grouped = digits.includes(',');
  const fmt = (n: number) => prefix + (grouped ? n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : n.toFixed(decimals)) + suffix;
  const t = useTween<HTMLSpanElement>(value, fmt, { animate });
  return <span ref={t.ref} className={className ? `wk-num ${className}` : 'wk-num'}>{t.text}</span>;
}
