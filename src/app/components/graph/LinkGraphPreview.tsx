'use client';

import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { readFile } from '@/lib/tauri/fs';

const PREVIEW_LENGTH = 16_000;

export interface LinkGraphPreviewTarget {
  path: string;
  label: string;
}

interface LinkGraphPreviewProps {
  target: LinkGraphPreviewTarget;
  onKeepOpen: () => void;
  onLeave: () => void;
}

export function LinkGraphPreview({ target, onKeepOpen, onLeave }: LinkGraphPreviewProps) {
  const [content, setContent] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void readFile(target.path).then(
      (text) => {
        if (active) setContent(text.slice(0, PREVIEW_LENGTH + 1));
      },
      () => {
        if (active) setFailed(true);
      }
    );
    return () => {
      active = false;
    };
  }, [target.path]);

  return (
    <aside
      className="flex max-h-full w-full flex-col overflow-hidden rounded-xl border border-white/15 bg-surface shadow-xl"
      onMouseEnter={onKeepOpen}
      onMouseLeave={onLeave}
      onFocus={onKeepOpen}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onLeave();
      }}
    >
      <header
        className="truncate border-b border-white/10 px-4 py-2.5 text-xs font-medium text-foreground"
        title={target.label}
      >
        {target.label}
      </header>
      <div
        role="region"
        aria-label={`Preview of ${target.label}`}
        tabIndex={0}
        className="min-h-0 overflow-auto overscroll-contain px-4 py-3 text-xs leading-relaxed text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-light"
      >
        {content === null ? (
          <p role="status" className="text-foreground-muted">
            {failed ? 'This note could not be read.' : 'Loading note…'}
          </p>
        ) : content.trim() ? (
          <div className="break-words [&_blockquote]:border-l [&_blockquote]:pl-2 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:ml-4 [&_ol]:list-decimal [&_pre]:overflow-auto [&_ul]:list-disc [&>*+*]:mt-2">
            <ReactMarkdown skipHtml disallowedElements={['a', 'img']} unwrapDisallowed>
              {content.slice(0, PREVIEW_LENGTH)}
            </ReactMarkdown>
            {content.length > PREVIEW_LENGTH && (
              <p className="text-foreground-muted">Preview truncated.</p>
            )}
          </div>
        ) : (
          <p className="text-foreground-muted">This note is empty.</p>
        )}
      </div>
    </aside>
  );
}
