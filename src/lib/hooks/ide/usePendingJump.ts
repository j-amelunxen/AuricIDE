import { useCallback, useState } from 'react';
import type { FileLocation } from '@/lib/ide/types';

/**
 * The jump that waits for the editor. There is one at a time: a newer jump
 * takes the place of an older one that was not made yet. The editor makes it
 * when it shows the jump's file with that file's text, and reports it with
 * `finishJump`, so it is made once. A jump belongs to the file that is shown
 * when it is asked for: one for another file is not taken, and one that is
 * still waiting when another tab is shown is over.
 */
export function usePendingJump(activeTabId: string | null) {
  const [pending, setPending] = useState<FileLocation | undefined>(undefined);
  // The user has moved on to another tab. Coming back later does not jump.
  if (pending && pending.path !== activeTabId) setPending(undefined);

  /** A new object each time: the same place asked for twice is two jumps. */
  const jumpTo = useCallback((location: FileLocation) => setPending({ ...location }), []);
  const finishJump = useCallback(
    (jump: FileLocation) => setPending((now) => (now === jump ? undefined : now)),
    []
  );

  return {
    pendingJump: pending?.path === activeTabId ? pending : undefined,
    jumpTo,
    finishJump,
  };
}
