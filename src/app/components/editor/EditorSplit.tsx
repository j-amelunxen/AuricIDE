'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ResizablePanel } from '@/app/components/ide/ResizablePanel';
import { APP_CONFIG_KEYS, readAppPref, writeAppPref } from '@/lib/config/appConfig';
import {
  parseStoredSplitShare,
  shareOfSplit,
  sideWidthLimits,
  sideWidthOf,
} from '@/lib/editor/splitShare';

interface EditorSplitProps {
  /** The editor. It stays mounted whether or not there is a side. */
  children: ReactNode;
  /** What stands to the right of the editor, or null for the editor alone. */
  side: ReactNode | null;
  /** Names the side for the divider: "Resize preview". */
  sideLabel: string;
}

/**
 * The editor with an optional second pane to its right: the preview of a
 * Markdown file, the map of a code file. One divider, and one width for
 * whatever the side shows, kept as a share of the split so it holds when the
 * window changes its size. The editor keeps its minimum width first: in a
 * split too narrow for both, the side is left out until there is room again.
 */
export function EditorSplit({ children, side, sideLabel }: EditorSplitProps) {
  const split = useRef<HTMLDivElement>(null);
  const [total, setTotal] = useState(0);
  const [share, setShare] = useState(() =>
    parseStoredSplitShare(readAppPref(APP_CONFIG_KEYS.editorSplitShare))
  );

  // Measured before the first paint, so the side does not open at a guessed width.
  useLayoutEffect(() => {
    const element = split.current;
    if (!element) return;
    const measure = () => setTotal(element.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const limits = sideWidthLimits(total);
  const width = sideWidthOf(share, total);
  const follow = (width: number) => {
    const next = shareOfSplit(width, total);
    if (next !== null) setShare(next);
    return next;
  };

  return (
    <div ref={split} data-testid="editor-split" className="flex h-full w-full">
      <div className="relative h-full min-w-0 flex-1">{children}</div>
      {side && limits && width !== null && (
        <ResizablePanel
          direction="horizontal"
          handlePosition="start"
          className="h-full shrink-0"
          defaultSize={width}
          size={width}
          minSize={limits.min}
          maxSize={limits.max}
          handleLabel={`Resize ${sideLabel}`}
          onResize={follow}
          onResizeEnd={(width) => {
            const next = follow(width);
            if (next !== null) writeAppPref(APP_CONFIG_KEYS.editorSplitShare, String(next));
          }}
        >
          {side}
        </ResizablePanel>
      )}
    </div>
  );
}
