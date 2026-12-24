import { useEffect } from 'react';
import { useStore } from '@/lib/store';
import { codeIndexOpen, codeIndexStatus, onCodeIndexStatus } from '@/lib/tauri/codeNavigation';

/**
 * Keeps the code index of the open project: starts its scan and holds the
 * scan's progress in the store while the project is open.
 */
export function useCodeIndex(projectRoot: string | null): void {
  useEffect(() => {
    if (!projectRoot) return;
    const { setCodeIndexStatus } = useStore.getState();
    let open = true;
    let reported = false;

    const unsubscribe = onCodeIndexStatus((status) => {
      // A scan of the project that was open before may still be running.
      if (status.projectRoot !== projectRoot) return;
      reported = true;
      setCodeIndexStatus(status);
    });

    // A scan can report before the listener is registered. One question covers
    // that; a report that came in meanwhile is the newer of the two.
    void codeIndexOpen(projectRoot)
      .then(() => codeIndexStatus(projectRoot))
      .then((status) => {
        if (open && !reported && status) setCodeIndexStatus(status);
      });

    return () => {
      open = false;
      unsubscribe();
      setCodeIndexStatus(null);
    };
  }, [projectRoot]);
}
