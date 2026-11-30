/** Escape sequences terminals draw with: CSI (colours, cursor moves), OSC (titles, links), and
    the two-character ones. */
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u009b[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

/** Host and port, then optionally a path; the port must end at a character no address continues with. */
const LOCAL = /http:\/\/(?:localhost|127\.0\.0\.1):(\d{1,5})(?![\w-]|\.\w)((?:[/?#][^\s'"<>`]*)?)/g;
// Fetch restricted ports. Skip incidental addresses
// such as SSH or port 1 in test output and keep scanning for the actual web app.
const BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103,
  104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513,
  514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720,
  1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);
const TRAILING = /[.,;:!?)\]}'"]+$/;

/** The first local address in `text`, and whether it runs to the very end (so more output may
    still lengthen it). */
export function firstLocal(text: string): { url: string; atEnd: boolean } | null {
  const clean = stripAnsi(text);
  for (const m of clean.matchAll(LOCAL)) {
    const port = Number(m[1]);
    if (port < 1 || port > 65_535 || BLOCKED_PORTS.has(port)) continue;
    return { url: m[0].replace(TRAILING, ''), atEnd: m.index + m[0].length === clean.length };
  }
  return null;
}

export function findLocalUrl(text: string): string | null {
  return firstLocal(text)?.url ?? null;
}
