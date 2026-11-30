import { useLayoutEffect, useRef } from 'react';
import { stripAnsi } from './findLocalUrl.ts';

/** Long outputs show their last lines. */
const MAX_OUTPUT_LINES = 2000;
function outputText(text: string): string {
  const clean = stripAnsi(text);
  const lines = clean.split('\n');
  return lines.length <= MAX_OUTPUT_LINES ? clean : `…\n${lines.slice(-MAX_OUTPUT_LINES).join('\n')}`;
}

export function TerminalOutput({ output }: { output: string }) {
  const out = useRef<HTMLPreElement>(null);
  // A command's output streams in: keep its newest lines in view unless the owner scrolled up.
  const atBottom = useRef(true);
  useLayoutEffect(() => {
    const el = out.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [output]);
  return (
    <pre ref={out} className="pv-output" onScroll={(e) => {
      const el = e.currentTarget;
      atBottom.current = el.scrollHeight - el.clientHeight - el.scrollTop < 24;
    }}>{outputText(output)}</pre>
  );
}
