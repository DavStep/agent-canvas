// A count that rolls to its new value, like a counter's wheel: up when it grows, down when it
// shrinks. Only the new figure is in the page (the old one is simply gone), so its text is always
// the count. The first value stands still. See docs/motion.md, "Micrographics".
import { useRef } from 'react';

export function Roll({ value, className }: { value: number; className?: string }) {
  const seen = useRef(value);
  const dir = useRef<'up' | 'down' | null>(null);
  // Idempotent under a repeated render: the second pass finds the value already seen.
  if (seen.current !== value) {
    dir.current = value > seen.current ? 'up' : 'down';
    seen.current = value;
  }
  return (
    <span className={className ? `roll ${className}` : 'roll'}>
      <span key={value} className="roll-n" data-dir={dir.current ?? undefined}>{value}</span>
    </span>
  );
}
