import { promptLine } from '../../../shared/attachments.ts';

/** Format a first-message preview for display as a thread title. */
export function titleFromPreview(preview: string): string {
  return promptLine(preview.trim()).replace(/^\p{Ll}/u, letter => letter.toUpperCase());
}
