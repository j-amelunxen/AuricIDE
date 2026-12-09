import { useCallback, useEffect, useMemo } from 'react';
import type { EditorView } from '@codemirror/view';
import type { Compartment } from '@codemirror/state';
import { useStore } from '@/lib/store';
import { selectBlameHunks } from '@/lib/store/gitSlice';
import { repoForPath, relativeToRepo } from '@/lib/git/repos';
import { createGitGutter, diffToLineChanges } from '@/lib/editor/gitGutterExtension';
import { createBlameGutter, hunkContainingLine } from '@/lib/editor/blameGutterExtension';
import { diffTabId } from '@/lib/git/diffTabId';
import { isVirtualTabId } from '@/lib/git/virtualTabId';
import { createStatusSignatureSelector } from '@/lib/git/statusSignature';
import { getGitDiffCommit, type BlameHunk } from '@/lib/tauri/git';

const NO_STATUSES: never[] = [];

interface UseEditorGitExtensionsOptions {
  viewRef: React.RefObject<EditorView | null>;
  compartments: React.MutableRefObject<Record<string, Compartment>>;
  filePath?: string;
}

export function useEditorGitExtensions({
  viewRef,
  compartments,
  filePath,
}: UseEditorGitExtensionsOptions) {
  const isDirty = useStore((s) => s.openTabs.find((t) => t.id === filePath)?.isDirty ?? false);
  const signatureOf = useMemo(() => createStatusSignatureSelector(), []);
  const statusSignature = useStore((s) => {
    if (!filePath) return '';
    const repo = repoForPath(filePath, s.repos);
    if (!repo) return '';
    const relativePath = relativeToRepo(filePath, repo.path);
    return signatureOf(s.repoStates[repo.path]?.fileStatuses ?? NO_STATUSES, relativePath);
  });

  // Last-saved gutter, not live keystrokes: skip while the buffer is dirty,
  // refetch after save (isDirty → false) and when git status for this path
  // changes (commit / discard).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const repos = useStore.getState().repos;
    const repo = filePath ? repoForPath(filePath, repos) : null;
    if (!repo || !filePath) {
      view.dispatch({ effects: compartments.current.gitGutter.reconfigure(createGitGutter([])) });
      return;
    }
    if (isDirty) return;
    const relativePath = relativeToRepo(filePath, repo.path);
    let cancelled = false;

    (async () => {
      try {
        const [{ getGitDiff }, { parseDiff }] = await Promise.all([
          import('@/lib/tauri/git'),
          import('@/lib/git/parseDiff'),
        ]);
        const diff = await getGitDiff(repo.path, relativePath);
        const changes = diffToLineChanges(parseDiff(diff));
        if (!cancelled && viewRef.current) {
          viewRef.current.dispatch({
            effects: compartments.current.gitGutter.reconfigure(createGitGutter(changes)),
          });
        }
      } catch {
        if (!cancelled && viewRef.current) {
          viewRef.current.dispatch({
            effects: compartments.current.gitGutter.reconfigure(createGitGutter([])),
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [compartments, filePath, isDirty, statusSignature, viewRef]);

  const blameVisible = useStore((s) => s.blameVisible);
  const blameHunks = useStore((s) => selectBlameHunks(s, filePath));
  const isFileTab = !!filePath && !isVirtualTabId(filePath);
  const repoForFile = useStore((s) => (filePath ? repoForPath(filePath, s.repos) : null));
  const showBlameToggle = !!repoForFile && isFileTab;

  const openBlameHunk = useCallback(
    async (hunk: BlameHunk) => {
      const store = useStore.getState();
      if (!filePath || isVirtualTabId(filePath)) return;
      const repo = repoForPath(filePath, store.repos);
      if (!repo) return;
      const relativePath = relativeToRepo(filePath, repo.path);
      const sourcePath = hunk.sourcePath || relativePath;
      try {
        const patch = await getGitDiffCommit(repo.path, hunk.oid, sourcePath);
        const source = { kind: 'revision' as const, oid: hunk.oid, summary: hunk.summary };
        const id = diffTabId(source, sourcePath, repo.path);
        store.setDiffTab(id, { patch, filePath: sourcePath, source, repoPath: repo.path });
        store.openTab({
          id,
          path: sourcePath,
          name: `${sourcePath.split('/').pop()} @ ${hunk.oid.slice(0, 7)}`,
        });
        if (store.historyPath === relativePath) {
          store.setHistorySelectedOid(hunk.oid);
        }
      } catch (error) {
        store.showToast(`Could not open the blamed revision: ${String(error)}`, 'error');
      }
    },
    [filePath]
  );

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const repos = useStore.getState().repos;
    const repo = filePath ? repoForPath(filePath, repos) : null;
    if (!blameVisible || !repo || !filePath || isVirtualTabId(filePath)) {
      view.dispatch({ effects: compartments.current.blameGutter.reconfigure([]) });
      return;
    }
    if (isDirty) return;
    const relativePath = relativeToRepo(filePath, repo.path);
    void useStore.getState().loadBlame(repo.path, relativePath);
  }, [blameVisible, compartments, filePath, isDirty, viewRef]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (!blameVisible || !filePath || isVirtualTabId(filePath)) {
      view.dispatch({ effects: compartments.current.blameGutter.reconfigure([]) });
      return;
    }
    view.dispatch({
      effects: compartments.current.blameGutter.reconfigure(
        createBlameGutter(blameHunks, (hunk) => void openBlameHunk(hunk))
      ),
    });
  }, [blameVisible, blameHunks, compartments, filePath, openBlameHunk, viewRef]);

  const blamedRevisionAt = (line: number) =>
    blameVisible ? hunkContainingLine(blameHunks, line) : null;

  return { blameVisible, showBlameToggle, blamedRevisionAt, openBlameHunk };
}
