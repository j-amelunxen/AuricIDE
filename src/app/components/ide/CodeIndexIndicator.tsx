'use client';

import { useState } from 'react';
import { useStore } from '@/lib/store';

/**
 * The code index scan in the status bar: a running count while the project is
 * read, nothing before and after.
 *
 * The count changes with every file, so it is plain text. Screen readers hear
 * of the scan twice, when it starts and when it ends, from a status region of
 * its own that stays in place for both.
 */
export function CodeIndexIndicator() {
  const status = useStore((s) => s.codeIndexStatus);
  const scanning = status?.state === 'scanning';

  const [heard, setHeard] = useState({ scanning, message: '' });
  if (heard.scanning !== scanning) {
    const ended = status?.state === 'ready' ? 'Code indexing finished' : '';
    setHeard({ scanning, message: scanning ? 'Code indexing started' : ended });
  }

  return (
    <>
      {scanning && (
        <span data-testid="code-index-indicator" className="tabular-nums">
          Indexing code{status.total > 0 && ` ${status.indexed} / ${status.total}`}
        </span>
      )}
      <span role="status" className="sr-only">
        {heard.message}
      </span>
    </>
  );
}
