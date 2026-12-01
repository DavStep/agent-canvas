// A hatched divider: a short band of fine diagonal lines across the width (micro.css .hatch).
// Horizontal only: never a stripe down one side. See docs/motion.md, "Micrographics".
export function HatchRule({ className }: { className?: string }) {
  return <hr className={className ? `hatch ${className}` : 'hatch'} aria-hidden="true" />;
}
