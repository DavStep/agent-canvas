import type { ReactNode } from 'react';
import type { Inline } from './Markdown.tsx';
import { ChatFile } from './ChatFile.tsx';
import { MediaPreview } from './ChatMedia.tsx';
import { openExternal } from '../bridge.ts';
import { CodeOrSession, TextWithSessions } from './sessionLinks.tsx';

/** A link handed to the owner's browser (or mail app); the page itself never navigates. */
export function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      title={href}
      className="md-link"
      rel="noreferrer"
      onClick={(e) => { e.preventDefault(); openExternal(href).catch(() => {}); }}
      // A middle click would ask for a new window; it opens in the browser the same way.
      onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); openExternal(href).catch(() => {}); } }}
    >
      {children}
    </a>
  );
}

export function Inlines({ nodes }: { nodes: Inline[] }): ReactNode {
  return nodes.map((n, i) => {
    switch (n.type) {
      case 'file': return <ChatFile key={i + n.file} file={n.file} label={n.label} citation={n.citation}><Inlines nodes={n.children} /></ChatFile>;
      case 'media': return <MediaPreview key={i} media={n.media} />;
      case 'text': return <TextWithSessions key={i} text={n.text} />;
      case 'code': return <CodeOrSession key={i} text={n.text} />;
      case 'strong': return <strong key={i}><Inlines nodes={n.children} /></strong>;
      case 'em': return <em key={i}><Inlines nodes={n.children} /></em>;
      case 'link': return <Link key={i} href={n.href}><Inlines nodes={n.children} /></Link>;
    }
  });
}
