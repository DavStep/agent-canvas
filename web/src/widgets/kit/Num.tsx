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
