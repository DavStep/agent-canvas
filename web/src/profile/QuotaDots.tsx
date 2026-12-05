// S/05. Dim dots are spent, the bright remainder is on the right.
export function QuotaDots({ left, label, description }: { left: number; label: string; description?: string }) {
  const lit = Math.round(left / 5);
  return <svg className="quota-dots" viewBox="0 0 140 8" role="meter" aria-label={label}
    aria-valuemin={0} aria-valuemax={100} aria-valuenow={left} aria-valuetext={description ?? `${left}% left`}>
    {Array.from({ length: 20 }, (_, i) => <circle key={i} className={i >= 20 - lit ? 'is-lit' : undefined} cx={3.5 + 7 * i} cy={4} r={2.3} />)}
  </svg>;
}
