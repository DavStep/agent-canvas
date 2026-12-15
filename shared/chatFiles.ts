// A file is offered only by a completed reply. The main process checks the same link
// in that reply before looking at the disk. No file URL is ever handed to Chromium.
export type ChatFileAction = 'info' | 'save' | 'reveal' | 'open';
export type ChatFileResult = { status: 'available'; size: number } |
  { status: 'missing' | 'exists' | 'same' | 'cancelled' | 'saved' | 'opened' | 'error' };

const DOCUMENT = /\.(?:pdf|docx?|xlsx?|pptx?|pages|numbers|key|odt|ods|rtf|txt|csv|tsv|html?|epub|zip|7z|rar|tar|gz|tgz|bz2|xz|dmg|pkg|apk|wav|mp3|m4a|flac|blend|glb|stl|fig|psd|svg)$/i;

function localPath(target: string): string | null {
  const bracketed = target.startsWith('<') && target.endsWith('>');
  let file = bracketed ? target.slice(1, -1) : target;
  const url = file.startsWith('file:///');
  if (url) file = file.slice('file://'.length);
  if (!file.startsWith('/') || file.length > 4096 || /[?#]/.test(file)) return null;
  if (url || !bracketed) {
    try { file = decodeURIComponent(file); } catch { return null; }
  }
  if (/[\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(file)
    || file.slice(1).split('/').some(step => !step || step === '.' || step === '..')) return null;
  return file;
}

/** Finder can reveal source links without doing a metadata lookup for each citation. */
export function citationPath(target: string): string | null {
  const file = localPath(target.replace(/(?::\d+(?::\d+)?|#L\d+(?:C\d+)?(?:-L?\d+)?)(?=>?$)/i, ''));
  return file && /\/[^/]+\.[a-z0-9]+$/i.test(file) ? file : null;
}

export function chatFileLink(target: string, label: string): string | null {
  const file = localPath(target);
  if (!file) return null;
  // A bare source citation (including line anchors) stays prose. Explicit delivery
  // also supports source files, data and formats we don't recognise.
  return DOCUMENT.test(file) || /\/SKILL\.md$/i.test(file) || /\/(?:\.agent-canvas\/artifacts|artifacts\/inbox)\//.test(file)
    || /\b(?:download|save as)\b/i.test(label) ? file : null;
}

// Only offer explicit Open for documents. Archives and unrecognised files get Finder.
export const canOpenChatFile = (file: string) => /\.(?:pdf|html?|md|txt)$/i.test(file);
