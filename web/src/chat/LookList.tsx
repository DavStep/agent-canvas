// Under a finished turn's divider: exactly what it made to look at (SessionView.look). Images and
// videos as thumbnails that open in the viewer, each file's name revealing it in Finder, a running
// preview as a link. Opening any of them is looking: the session's state drops to Done.
import type { LookItem } from '../../../shared/types.ts';
import { shortPath } from '../../../shared/attention.ts';
import { openExternal, revealFile } from '../bridge.ts';
import { MediaPreview } from './ChatMedia.tsx';

const fileName = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

export function LookList({ items, onOpen }: { items: readonly LookItem[]; onOpen(): void }) {
  if (!items.length) return null;
  const inline = items.filter((i) => i.kind !== 'preview' && !i.path).length;
  return <ul className="t-look" aria-label="To look at">
    {items.map((item) => {
      if (item.kind === 'preview' && item.url) {
        const url = item.url;
        return <li key={`p${url}`} className="t-look-preview">
          <button type="button" onClick={() => { onOpen(); openExternal(url).catch(() => {}); }} title={`Open ${url}`}>
            Preview · {url.replace(/^https?:\/\//, '')}
          </button>
        </li>;
      }
      if (!item.path) return null;
      const file = item.path;
      return <li key={file} className="t-look-file">
        {/* A press or a key on the thumbnail opens it: the owner has looked. */}
        <div className="t-look-thumb" onPointerDownCapture={onOpen} onKeyDownCapture={(e) => { if (e.key === 'Enter' || e.key === ' ') onOpen(); }}>
          <MediaPreview media={{ kind: item.kind === 'video' ? 'video' : 'image', src: file, label: fileName(file) }} />
        </div>
        <button type="button" className="t-look-path" title={`Show ${shortPath(file)} in Finder`}
          onClick={() => { onOpen(); revealFile(file).catch(() => {}); }}>{fileName(file)}</button>
      </li>;
    })}
    {inline > 0 && <li className="t-look-inline">{inline === 1 ? 'A screenshot' : `${inline} screenshots`} in the conversation above</li>}
  </ul>;
}
