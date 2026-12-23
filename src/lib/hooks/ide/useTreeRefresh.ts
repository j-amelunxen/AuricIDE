'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useStore } from '@/lib/store';
import { collectLoadedDirs, findNodeByPath } from '@/lib/store/fileTreeSlice';
import { readDirectory, listAllFiles, type FileEntry } from '@/lib/tauri/fs';
import { resolveGitStatusForPath } from '@/lib/git/resolveGitStatus';
import {
  applyFolderDates,
  buildNodes,
  restampGitStatus,
  sameEntryPaths,
} from '@/lib/explorer/treeRefresh';
import { createCoalescingRunner } from '@/lib/ide/coalescingRunner';
import { createCostBoundedRunner, type CostBoundedRunner } from '@/lib/ide/costBoundedRunner';
import { recheckEvidenceAfterFileChange } from '@/lib/evidence/recheckAfterFileChange';
import type { TreeChangeSummary } from '@/lib/ide/fsEventRouter';
import { perfBreadcrumbs } from '@/lib/perf/freezeProbe';
import { DISCARD_UNSAVED_PM } from '@/lib/pm/unsavedLeave';
import type { GitFileStatus } from '@/lib/tauri/git';
import type { GitRepoState } from '@/lib/store/gitSlice';
import type { IDEState } from './liveIDEState';
import { resetProjectView } from './projectView';

/** repoPath -> that repo's fileStatuses, built once per refresh rather than once per tree node. */
export function statusesByRepo(
  repoStates: Record<string, GitRepoState>
): Record<string, GitFileStatus[]> {
  const result: Record<string, GitFileStatus[]> = {};
  for (const path in repoStates) result[path] = repoStates[path].fileStatuses;
  return result;
}

interface IndexScope {
  discoverRepos: boolean;
  listFiles: boolean;
}

const FULL: IndexScope = { discoverRepos: true, listFiles: true };
/**
 * Share of the time that rebuilding the project file list for file events may
 * take. The rebuild walks the whole project, so a tenth keeps it unnoticeable
 * in a small project and bounded in a huge one. See `createCostBoundedRunner`.
 */
const FILE_LIST_TIME_SHARE = 0.1;
/** Callers that cannot say what changed get the expensive, always-correct answer. */
const STRUCTURAL: TreeChangeSummary = { structural: true, ignoreRulesChanged: false };

interface TreeChange {
  dirs: string[];
  summary: TreeChangeSummary;
}

export function mergeTreeChanges(a: TreeChange, b: TreeChange): TreeChange {
  return {
    dirs: [...new Set([...a.dirs, ...b.dirs])],
    summary: {
      structural: a.summary.structural || b.summary.structural,
      ignoreRulesChanged: a.summary.ignoreRulesChanged || b.summary.ignoreRulesChanged,
    },
  };
}

/**
 * One merge-state read per repo per status refresh, so a merge started (or
 * aborted) in a terminal shows up in Source Control with the next refresh.
 */
async function refreshMergeStates(): Promise<void> {
  const { repos, refreshMergeState } = useStore.getState();
  await Promise.all(repos.map((repo) => refreshMergeState(repo.path)));
}

function gitStatusCounts(repoStates: Record<string, GitRepoState>): Record<string, number> {
  let statuses = 0;
  for (const path in repoStates) statuses += repoStates[path].fileStatuses.length;
  return { repos: Object.keys(repoStates).length, statuses };
}

export function useTreeRefresh(
  state: IDEState,
  confirm: (options: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>
) {
  const rootRefresh = useRef(0);
  const confirmLeaveUnsavedPm = useCallback(async (): Promise<boolean> => {
    if (!useStore.getState().pmDirty) return true;
    const go = await confirm(DISCARD_UNSAVED_PM);
    if (!go) return false;
    useStore.getState().discardPmChanges();
    return true;
  }, [confirm]);

  const leaveWorkPlace = useCallback(async (): Promise<boolean> => {
    if (!(await confirmLeaveUnsavedPm())) return false;
    useStore.getState().closeWorkPlace();
    return true;
  }, [confirmLeaveUnsavedPm]);

  const listProjectFiles = useCallback(
    async (rootPath: string, isCurrent: () => boolean): Promise<void> => {
      const files = await perfBreadcrumbs.span(
        'list-all-files',
        () => listAllFiles(rootPath),
        (listed) => ({ paths: listed.length })
      );
      if (!isCurrent()) return;
      await perfBreadcrumbs.span('set-all-files', async () => state.setAllFiles(files));
    },
    [state]
  );

  const refreshProjectIndexes = useCallback(
    async (
      rootPath: string,
      scope: IndexScope,
      isCurrent: () => boolean,
      onGitReady?: () => void
    ): Promise<void> => {
      const store = useStore.getState();
      const gitRefresh = perfBreadcrumbs
        .span(
          scope.discoverRepos ? 'git-discover-refresh' : 'git-status-refresh',
          () =>
            scope.discoverRepos ? store.discoverAndRefreshGit(rootPath) : store.refreshGitStatus(),
          () => gitStatusCounts(useStore.getState().repoStates)
        )
        .then(() => {
          if (!isCurrent()) return;
          onGitReady?.();
          return refreshMergeStates();
        });
      // An opened or manually refreshed project is listed now. File events ask
      // for the list through `requestFileList`, which bounds what it may cost.
      const fileList = scope.listFiles
        ? listProjectFiles(rootPath, isCurrent).catch(() => undefined)
        : Promise.resolve();
      await Promise.all([gitRefresh.catch(() => undefined), fileList]);
    },
    [listProjectFiles]
  );

  const listProjectFilesRef = useRef(listProjectFiles);
  useEffect(() => {
    listProjectFilesRef.current = listProjectFiles;
  });
  const fileListRunnerRef = useRef<CostBoundedRunner | null>(null);
  const fileListRootRef = useRef<string | null>(null);
  useEffect(() => () => fileListRunnerRef.current?.dispose(), []);

  /**
   * Rebuilds the project file list for a change the watcher reported. It runs
   * beside the tree refresh and never inside it: the changed folders are one
   * read each, the list is a walk of everything.
   */
  const requestFileList = (rootPath: string): void => {
    fileListRunnerRef.current ??= createCostBoundedRunner(async () => {
      const root = fileListRootRef.current;
      if (!root) return;
      const before = useStore.getState().allFilePaths;
      await listProjectFilesRef.current(root, () => useStore.getState().rootPath === root);
      // `file_exists` evidence reads the list, which lands after the sweep
      // the file events themselves started.
      if (useStore.getState().allFilePaths !== before) recheckEvidenceAfterFileChange();
    }, FILE_LIST_TIME_SHARE);
    if (fileListRootRef.current !== rootPath) {
      // What the last project's walk cost says nothing about this one.
      fileListRootRef.current = rootPath;
      fileListRunnerRef.current.reset();
    }
    fileListRunnerRef.current.request();
  };

  const badgeResolver = () => {
    const { repos, repoStates } = useStore.getState();
    const statuses = statusesByRepo(repoStates);
    return (path: string) => resolveGitStatusForPath(path, repos, statuses);
  };

  const applyRootEntries = (entries: FileEntry[]) => {
    const current = useStore.getState().fileTree ?? [];
    const { nodes, changed } = buildNodes(entries, current, badgeResolver());
    if (changed) state.setFileTree(nodes);
  };

  const handleRefresh = useCallback(
    async (dir?: string, isRoot?: boolean): Promise<FileEntry[] | undefined> => {
      const path = dir || state.rootPath;
      if (!path) return;

      if (!dir || isRoot || dir === state.rootPath) {
        const request = ++rootRefresh.current;
        const isCurrent = () =>
          rootRefresh.current === request && useStore.getState().rootPath === path;
        const listing = perfBreadcrumbs.span(
          'read-explorer-root',
          () => readDirectory(path, { cachedFolderDatesOnly: true }),
          (entries) => ({ entries: entries.length })
        );
        const indexes = refreshProjectIndexes(path, FULL, isCurrent, () => {
          const tree = useStore.getState().fileTree;
          const stamped = restampGitStatus(tree, badgeResolver());
          if (stamped !== tree) state.setFileTree(stamped);
        });
        // A ready listing is usable before Git discovery and indexing finish.
        // Reconcile Git badges against the live tree so expansions survive.
        // Folder dates arrive later, on `folder-dates-ready`, from the cache.
        const entries = await listing;
        if (isCurrent()) applyRootEntries(entries);
        await indexes;
        return entries;
      } else {
        const root = useStore.getState().rootPath;
        // Same shallow read as expand. The seed walk owns subtree dates;
        // a refresh must not start a second one while that pass is open.
        const entries = await readDirectory(path, { cachedFolderDatesOnly: true });
        if (root !== useStore.getState().rootPath) return entries;
        const existing = findNodeByPath(useStore.getState().fileTree ?? [], path)?.children ?? [];
        const { nodes, changed } = buildNodes(entries, existing, badgeResolver());
        if (changed) state.setDirectoryChildren(path, nodes);
        return entries;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the helpers read the store, not render scope
    [state, refreshProjectIndexes]
  );

  const handleFolderDatesReady = useCallback(
    async (root: string): Promise<void> => {
      if (!root || useStore.getState().rootPath !== root) return;
      const request = rootRefresh.current;
      const isCurrent = () =>
        rootRefresh.current === request && useStore.getState().rootPath === root;

      // Deepest first, one at a time. A parent rewrite must see children that
      // already carry their dates. These reads are shallow cache lookups.
      const loaded = [...collectLoadedDirs(useStore.getState().fileTree ?? [])].reverse();
      for (const dir of loaded) {
        if (!isCurrent()) return;
        await handleRefresh(dir);
      }
      if (!isCurrent()) return;
      const entries = await perfBreadcrumbs.span('read-explorer-folder-dates', () =>
        readDirectory(root, { cachedFolderDatesOnly: true })
      );
      if (!isCurrent()) return;
      const tree = useStore.getState().fileTree ?? [];
      const dated = applyFolderDates(tree, entries);
      if (dated !== tree) state.setFileTree(dated);
    },
    [handleRefresh, state]
  );

  const refreshChangedDirs = async ({ dirs, summary }: TreeChange): Promise<void> => {
    const rootPath = state.rootPath;
    if (!rootPath) return;
    const isCurrent = () => useStore.getState().rootPath === rootPath;

    const touchesRoot = dirs.includes(rootPath);
    perfBreadcrumbs.add('fs-flush', { dirs: dirs.length, root: touchesRoot, ...summary });
    // The list only changes when paths appear or vanish; walking the project
    // again for a content write is the most expensive no-op here.
    if (summary.structural) requestFileList(rootPath);

    if (touchesRoot) {
      await perfBreadcrumbs.span('root-refresh', async () => {
        const entries = await readDirectory(rootPath, { cachedFolderDatesOnly: true });
        if (!isCurrent()) return;
        // Repos are rediscovered only when the root's own entries changed —
        // saving `.gitignore` in place does not add or remove a repository.
        const rootChanged = !sameEntryPaths(entries, useStore.getState().fileTree ?? []);
        await refreshProjectIndexes(
          rootPath,
          { discoverRepos: summary.structural && rootChanged, listFiles: false },
          isCurrent
        );
        if (isCurrent()) applyRootEntries(entries);
      });
    } else {
      await refreshProjectIndexes(rootPath, { discoverRepos: false, listFiles: false }, isCurrent);
    }

    if (!isCurrent()) return;
    const loaded = collectLoadedDirs(useStore.getState().fileTree ?? []);
    const targets = dirs.filter((dir) => dir !== rootPath && loaded.has(dir));
    await Promise.all(targets.map((dir) => handleRefresh(dir).catch(() => undefined)));

    if (summary.ignoreRulesChanged && isCurrent()) {
      const tree = useStore.getState().fileTree ?? [];
      const restamped = restampGitStatus(tree, badgeResolver());
      if (restamped !== tree) state.setFileTree(restamped);
    }
  };

  // One refresh at a time; events arriving meanwhile become one follow-up.
  const refreshChangedDirsRef = useRef(refreshChangedDirs);
  useEffect(() => {
    refreshChangedDirsRef.current = refreshChangedDirs;
  });
  const refreshRunnerRef = useRef<ReturnType<typeof createCoalescingRunner<TreeChange>> | null>(
    null
  );

  const handleRefreshDirs = useCallback(
    (changedDirs: string[], summary: TreeChangeSummary = STRUCTURAL): Promise<void> => {
      refreshRunnerRef.current ??= createCoalescingRunner<TreeChange>(
        (change) => refreshChangedDirsRef.current(change),
        mergeTreeChanges
      );
      return refreshRunnerRef.current.submit({ dirs: changedDirs, summary });
    },
    []
  );

  const handleCloseProject = useCallback(() => {
    state.closeProject();
    useStore.getState().closeWorkPlace();
    state.setBottomCollapsed(true);
    resetProjectView(state);
    state.setSelectedPaths([]);
    state.setSelectionAnchor(null);
  }, [state]);

  return {
    confirmLeaveUnsavedPm,
    leaveWorkPlace,
    handleRefresh,
    handleRefreshDirs,
    handleFolderDatesReady,
    handleCloseProject,
  };
}
