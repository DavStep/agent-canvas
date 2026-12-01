// Text, files and gallery.
import { useState } from 'react';
import type { Block } from '../../../../shared/widgets/schema.ts';
import { boardImageUrl } from '../../../../shared/boardItems.ts';
import { DiffView } from '../../chat/DiffView.tsx';
import { Markdown } from '../../chat/Markdown.tsx';
import { useAgui } from '../../agui/useAgui.tsx';
import { Icon } from '../kit/Icon.tsx';
import { useWidgetData } from '../data.tsx';

export const TextBlock = ({ block }: { block: Extract<Block, { type: 'text' }> }) => <div className="wk-text"><Markdown text={block.markdown} /></div>;

export function FilesBlock({ block }: { block: Extract<Block, { type: 'files' }> }) {
  const [open, setOpen] = useState(false);
  const added = block.files.reduce((a, f) => a + (f.added ?? 0), 0);
  const removed = block.files.reduce((a, f) => a + (f.removed ?? 0), 0);
  return (
    <div className="wk-files">
      <ul className="wk-rows">{block.files.map((f) => {
        const slash = f.path.lastIndexOf('/');
        return (
          <li key={f.path} className="wk-file" title={f.path}>
            <Icon name="file" />
            <span className="wk-path"><span className="wk-path-dir">{slash >= 0 ? f.path.slice(0, slash + 1) : ''}</span>{f.path.slice(slash + 1)}</span>
            {f.status && f.status !== 'modified' && <span className="wk-file-status">{f.status}</span>}
            {(f.added !== undefined || f.removed !== undefined) && <span className="wk-delta"><b className="is-add">+{f.added ?? 0}</b><b className="is-del">−{f.removed ?? 0}</b></span>}
          </li>
        );
      })}</ul>
      {block.diff && <>
        <button type="button" className="wk-link" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'Hide the diff' : 'Show the diff'}</button>
        {open && <div className="wk-diff"><DiffView diff={{ path: block.files[0]?.path ?? 'diff', unified: block.diff, added, removed }} showPath={false} /></div>}
      </>}
    </div>
  );
}

export function GalleryBlock({ block }: { block: Extract<Block, { type: 'gallery' }> }) {
  const data = useWidgetData();
  const agui = useAgui();
  const items = data?.layout?.items ?? [];
  return (
    <ul className="wk-gallery">
      {block.images.map((im, i) => {
        const item = items.find((x) => x.id === im.item);
        return (
          <li key={im.item} style={{ '--i': i } as React.CSSProperties}>
            {item ? <button type="button" className="wk-thumb" onClick={() => void agui?.client.perform('navigate_board', { kind: 'image', id: item.id })} title="Show it on the board">
              <img src={boardImageUrl(item, 'thumb')} alt={im.caption ?? item.caption ?? ''} loading="lazy" />
            </button> : <span className="wk-thumb is-missing"><Icon name="image" />Not on the board</span>}
            {im.caption && <span className="wk-caption">{im.caption}</span>}
          </li>
        );
      })}
    </ul>
  );
}
