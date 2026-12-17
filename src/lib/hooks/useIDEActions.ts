'use client';

import { perfBreadcrumbs } from '@/lib/perf/freezeProbe';
import { isMarkdownPath } from '@/lib/markdown/markdownPath';
import { useEffect, useRef, useCallback, useState } from 'react';
import { useStore } from '@/lib/store';
import { loadProjectData } from '@/lib/store/projectSession';
import { getProjectFilesInfo } from '@/lib/tauri/fs';
import { readProjectLinkEntries } from '@/lib/hooks/ide/projectLinkIndex';
import { listProviders } from '@/lib/tauri/providers';
import { filterProviders } from '@/lib/config/providerPolicy';
import { loadProviderPolicy } from '@/lib/config/projectConfig';
import { createFsEventRouter, type FsEventRouter } from '@/lib/ide/fsEventRouter';
import { indexedPathLookup } from '@/lib/ide/indexedPaths';
import { nextAttentionAgentId, withReviewFlags } from '@/lib/agents/attention';
import { flushAgentLog } from '@/lib/agents/events/persistence';
import { type OutputBatch } from '@/lib/agents/outputBatcher';
import { installLaneSummarySubscriber } from '@/lib/agents/laneSummarySubscriber';
import { installControlBridge } from '@/lib/agents/controlBridge';
import { installSupervisorAdoption } from '@/lib/agents/supervisorAdoption';
import { subscribeReviewPersistence } from '@/lib/git/review/reviewPersistence';
import { useFileWatcher } from '@/lib/hooks/useFileWatcher';
import { onFolderDatesReady } from '@/lib/tauri/watcher';
import { useBatchedAgentEvents } from '@/lib/hooks/useAgentEvents';
import { useAgentWaiting } from '@/lib/hooks/useAgentWaiting';
import { useAgentConsoleAutoOpen } from '@/lib/hooks/useAgentConsoleAutoOpen';
import { useActiveTabContentLoader } from '@/lib/hooks/useActiveTabContentLoader';
import { useActiveDiffLoader } from '@/lib/hooks/useActiveDiffLoader';
import { useCloseTabShortcut } from '@/lib/hooks/useCloseTabShortcut';
import { useMenuCommands } from '@/lib/hooks/useMenuCommands';
import { useNotificationInbox } from '@/lib/hooks/useNotificationInbox';
import { useShowSupervisorRuns } from '@/lib/hooks/useShowSupervisorRuns';
import { useAgentUsageSync } from '@/lib/hooks/useAgentUsageSync';
import { useMergeStateSync } from '@/lib/hooks/useMergeStateSync';
import { useTitleBarGutter } from '@/lib/hooks/useTitleBarGutter';
import type { IDEState } from './ide/liveIDEState';
import { type useIDEHandlers } from './useIDEHandlers';
import { createDoubleShiftDetector } from './doubleShift';

const appendAgentOutputBatch = (batch: OutputBatch) =>
  useStore.getState().appendAgentLogBatch(batch);

export function useIDEActions(state: IDEState, handlers: ReturnType<typeof useIDEHandlers>) {
  const [doubleShift] = useState(createDoubleShiftDetector);
  const fsRouterRef = useRef<FsEventRouter | null>(null);

  const handleRefreshRef = useRef(handlers.handleRefresh);
  const handleRefreshDirsRef = useRef(handlers.handleRefreshDirs);
  const handleFolderDatesReadyRef = useRef(handlers.handleFolderDatesReady);

  // The viewer content always follows the active tab (tab click, tab close, …)
  useActiveTabContentLoader(state.activeTabId, handlers.loadTabContent);
  useActiveDiffLoader();

  // Cmd/Ctrl+W closes the active tab, not the window
  useCloseTabShortcut();

  // The native menu runs commands through the same dispatch as the palette
  useMenuCommands(handlers.handleCommandExecute, state.rootPath);

  // The inbox spans projects, so it is not keyed on rootPath like the rest here
  useNotificationInbox();

  // Quick Access's "Show in Runs" lives outside the shell's state
  useShowSupervisorRuns(state.setActiveActivity);

  // Agent usage is per project: loaded when its database is ready, appended live
  useAgentUsageSync();

  // The scheduled-run watcher and the inbox data hook live in
  // `BackgroundWatchers` (ConnectedPanels), not here: they select agents,
  // notifications and inbox items, and this hook runs in the page root.

  // Opens the Agent Console once, in place of the start screen, if the user
  // has asked for that and an agent is already running with no project open.
  useAgentConsoleAutoOpen();

  // The header doubles as the window's title bar on macOS — this keeps the room
  // it leaves for the traffic lights honest when they come and go (fullscreen)
  useTitleBarGutter();

  // On mount: load recent projects and custom slash commands from localStorage
  useEffect(() => {
    state.loadRecentProjects();
    state.loadStarredProjects();
    state.loadRecentCommands();
    state.loadCustomSlashCommands();
    // Before the interrupted agents load below: that pass reconciles the
    // restored chains against the agents that actually came back.
    state.loadSkillCombos();
    state.loadBlueprintServerUrl();
    // Resolve the global scratch dir up front so scratch tabs can be
    // identified (icon, panel) before the panel is first opened.
    void useStore.getState().initScratches();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    import('@/lib/tauri/agents').then((m) => {
      m.checkCliStatus()
        .then(state.setCliConnected)
        .catch(() => {
          state.setCliConnected(false);
        });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The agent-log buffer is written on the activity throttle and whenever a run
  // ends; whatever is still in it when the window goes away has no later flush
  // to ride. Registered here rather than in the console, so it runs
  // whether or not that panel was ever opened. `pagehide` over `beforeunload`:
  // it is the one the webview actually fires on the way out. Best-effort by
  // nature — the write is fired, not awaited, exactly as everywhere else.
  useEffect(() => {
    const flush = () => void flushAgentLog();
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);

  // On mount: restore agents that were running when the app last quit
  // (shown as "interrupted" in the agents panel, resumable per click)
  useEffect(() => {
    void useStore.getState().loadInterruptedAgents();
  }, []);

  // Watches the fleet for the two moments a lane summary is produced (an
  // agent starts waiting on input, an agent stops) for as long as the IDE is
  // mounted — the console rail needs a summary whether or not it is open.
  useEffect(() => installLaneSummarySubscriber(), []);

  // Spawn and kill requests from the agent-control socket (`auric-mcp
  // --control`) run through the same store actions as the UI, and input typed
  // through it shows up in the feed. See docs/design-agent-control.md.
  useEffect(() => installControlBridge(() => useStore.getState()), []);

  // A resumed supervisor takes over its run folder's children in Rust; the
  // card list follows, so they stay in its tab family.
  useEffect(() => installSupervisorAdoption(useStore), []);

  // Review comments and viewed marks outlive the app session, per project.
  // See docs/design-merge-panel.md, "The diff viewer is a review panel now".
  useEffect(() => subscribeReviewPersistence(useStore, () => useStore.getState().rootPath), []);

  // A merge started, concluded or aborted in a terminal never reaches the
  // file watcher (it ignores .git/), so merge state is asked for instead.
  useMergeStateSync();

  // A project's own agent settings — its commit prompt, its ticket pattern —
  // replace the previous project's as soon as it is opened. Credentials it
  // still keeps from before the application/project split move up first, so
  // the settings screens show them where they now live.
  useEffect(() => {
    void (async () => {
      const { migrateProjectCredentials } = await import('@/lib/config/migrateCredentials');
      const { lifted } = await migrateProjectCredentials(state.rootPath ?? '');
      if (lifted.length > 0) {
        useStore
          .getState()
          .showToast(
            `Moved ${lifted.length} credential group${lifted.length === 1 ? '' : 's'} from this project to Settings → Application → Credentials`,
            'info'
          );
      }
      await useStore.getState().loadProjectAgentSettings(state.rootPath);
    })();
  }, [state.rootPath]);

  // Provider info for default model resolution, narrowed by the open project's
  // policy so anything reading the store's provider list offers only what this
  // project permits. Re-runs on a project switch, because the next project's
  // policy may permit a different set.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const fetched = await listProviders().catch(() => []);
      if (fetched.length === 0) return;
      const policy = await loadProviderPolicy(state.rootPath ?? '');
      const permitted = filterProviders(fetched, policy);
      // Nothing permitted leaves the previous list standing rather than
      // emptying a store other screens read from; the spawn dialogs are the
      // ones that report the lockout, and Rust is what enforces it.
      if (cancelled || permitted.length === 0) return;
      state.setProviders(permitted);
      state.setDefaultProvider(permitted[0]);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.rootPath]);

  // The router callbacks must always see the latest handleRefresh without
  // recreating the router (a recreate would drop pending debounce timers).
  useEffect(() => {
    handleRefreshRef.current = handlers.handleRefresh;
    handleRefreshDirsRef.current = handlers.handleRefreshDirs;
    handleFolderDatesReadyRef.current = handlers.handleFolderDatesReady;
  }, [handlers.handleRefresh, handlers.handleRefreshDirs, handlers.handleFolderDatesReady]);

  // File watcher — events split into two debounce lanes: regular file changes
  // refresh the tree; project DB writes (MCP server, external agents) reload
  // the PM/requirements/goals data behind Mission Control's counts.
  // Built exactly once, in an effect rather than during render: recreating it
  // would drop the pending debounce timers, and the callbacks read everything
  // they need through refs and the store rather than this render's scope.
  useEffect(() => {
    fsRouterRef.current = createFsEventRouter({
      isIndexedPath: (path) => indexedPathLookup(useStore.getState().allFilePaths)(path),
      onTreeChange: (changedDirs, summary) =>
        void handleRefreshDirsRef.current(changedDirs, summary),
      onProjectDataChange: () => {
        const s = useStore.getState();
        if (s.rootPath) loadProjectData(s, s.rootPath, 'refresh');
      },
      onEvidenceChange: () => {
        // Lazy: the engine itself skips goals without machine predicates,
        // so a quiet project costs nothing here.
        const s = useStore.getState();
        if (s.goalStationsDraft.length === 0) return;
        void import('@/lib/evidence/engine').then((m) => {
          // Judged stations wait for an agent to finish (below); asking the
          // judge again on every burst of saves costs a model call each time.
          void m.checkFrontStations(undefined, { skipJudged: true });
          // An out-of-band MCP agent may have claimed a station done; judge it.
          // Each claim is judged once, so repeating this per burst is cheap.
          void m.checkClaimedStations();
        });
      },
    });
  }, []);

  // Cancel pending refreshes on unmount and on rootPath change (prevents stale refresh from prior project)
  useEffect(() => {
    return () => fsRouterRef.current?.dispose();
  }, [state.rootPath]);

  useFileWatcher(
    state.rootPath,
    useCallback((event) => fsRouterRef.current?.handle(event), [])
  );

  useEffect(() => {
    return onFolderDatesReady((root) => {
      if (root !== useStore.getState().rootPath) return;
      void handleFolderDatesReadyRef.current(root);
    });
  }, []);

  // Agents a supervisor parked on purpose
  useAgentWaiting();
  // Agent event subscriptions
  const { updateAgentStatus } = state;
  // Output reaches the store once per frame, and before any status change.
  useBatchedAgentEvents(
    appendAgentOutputBatch,
    useCallback(
      (event) => {
        updateAgentStatus(event.agentId, event.status);
        // An agent finishing is the moment its evidence lands: re-check the
        // front of the goal it worked, whether it succeeded or crashed.
        if (event.status === 'idle' || event.status === 'error') {
          const agent = useStore.getState().agents.find((a) => a.id === event.agentId);
          const goalId =
            agent?.spawnedByGoalId ??
            (agent?.spawnedByTicketId
              ? useStore
                  .getState()
                  .goalStationsDraft.find((s) => s.ticketId === agent.spawnedByTicketId)?.goalId
              : undefined);
          if (goalId) {
            void import('@/lib/evidence/engine').then((m) => {
              void m.checkFrontStations(goalId);
              // The agent may have claimed a station done — judge it now too.
              void m.checkClaimedStations(goalId);
            });
          }
        }
      },
      [updateAgentStatus]
    )
  );

  useEffect(() => {
    if (!state.rootPath) return;
    let canceled = false;
    const path = state.rootPath;

    // Whether the two models are configured, resolved the way the backend
    // resolves them: the application-wide key unless this project overrides it.
    // Asking the project database alone reports every inherited key as missing,
    // and the switches that gate on these flags then cannot be turned on.
    void Promise.all([
      import('@/lib/config/credentialStatus'),
      import('@/lib/tauri/appCredentials'),
    ]).then(([{ isCredentialConfigured, readCredential }, { CREDENTIAL_NAMESPACES }]) => {
      void isCredentialConfigured(path, CREDENTIAL_NAMESPACES.llm).then((configured) => {
        if (canceled) return;
        state.setLlmConfigured(configured);
      });
      // The separate judge model is configured independently.
      void isCredentialConfigured(path, CREDENTIAL_NAMESPACES.judge).then((configured) => {
        if (canceled) return;
        state.setJudgeLlmConfigured(configured);
      });
      // Its name, so the Conductor panel can say which model would review
      // rather than pointing at a settings screen.
      void readCredential(path, CREDENTIAL_NAMESPACES.judge, 'model').then((judgeModel) => {
        if (canceled) return;
        state.setJudgeLlmModel(judgeModel);
      });
    });

    import('@/lib/tauri/fs').then((m) => {
      m.listAllFiles(path).then(async (files) => {
        if (canceled) return;
        state.setAllFiles(files);
        // Claims on machine-checked stations (older ones included, even those a
        // judge rejected) are settled by their predicate once the file list is
        // in. If the goals are not loaded yet, the next evidence sweep does it.
        if (useStore.getState().goalStationsDraft.length > 0) {
          void import('@/lib/evidence/engine').then((e) => e.checkClaimedStations());
        }

        const mdFiles = files.filter(isMarkdownPath);
        const entries = await perfBreadcrumbs.span(
          'project-index-read',
          () => readProjectLinkEntries(mdFiles, m.readFile, () => canceled),
          () => ({ files: files.length, markdown: mdFiles.length })
        );
        if (canceled || !entries) return;
        void perfBreadcrumbs.span('project-index-parse', async () =>
          useStore.getState().bulkSetLinkEntries(entries)
        );
      });
    });

    // Loading is the opener's (projectSession.loadProjectData); this effect
    // only owns the database connection's lifetime.
    void state.initProjectDb(path);

    return () => {
      canceled = true;
      state.closeProjectDb(path);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.rootPath]);

  useEffect(() => {
    if (state.fileSelectorOpen && state.rootPath) {
      getProjectFilesInfo(state.rootPath).then(state.setProjectFilesInfo);
    }
  }, [state.fileSelectorOpen, state.rootPath, state.setProjectFilesInfo]);

  // `state` and `handlers` are fresh objects every render — depending on them
  // would tear the global listener down and re-register it on each render.
  // The listener reads the freshest values through a ref instead and is
  // registered exactly once.
  const latest = useRef({ state, handlers });
  // After paint, not during render: the listener below only reads this from a
  // keyboard event, which cannot arrive before this render's effects have run.
  useEffect(() => {
    latest.current = { state, handlers };
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const { state, handlers } = latest.current;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === 'k') {
        e.preventDefault();
        state.setCommandPaletteOpen(!state.commandPaletteOpen);
      } else if (mod && e.key === 'p') {
        e.preventDefault();
        state.setFileSearchOpen(true);
      } else if (mod && e.shiftKey && e.key === 'F') {
        e.preventDefault();
        state.setFileSelectorOpen(true);
      } else if (mod && e.shiftKey && e.key === 'H') {
        e.preventDefault();
        state.setFindInFilesOpen(true);
      } else if (mod && !e.shiftKey && e.key === 'n') {
        e.preventDefault();
        void handlers.handleNewScratch();
      } else if (mod && e.key === 'b') {
        e.preventDefault();
        if (state.rootPath) state.setBottomCollapsed(!state.bottomCollapsed);
      } else if (mod && e.shiftKey && e.key === 'E') {
        e.preventDefault();
        state.setActiveActivity('explorer');
      } else if (mod && e.shiftKey && e.key === 'G') {
        e.preventDefault();
        state.setActiveActivity('source-control');
      } else if (mod && e.shiftKey && e.key === 'A') {
        // Jump to the next agent that needs a human — triage without
        // reaching for the mouse or scanning the panel. Inert while calm.
        e.preventDefault();
        const nextId = nextAttentionAgentId(
          withReviewFlags(state.agents, state.reviewedAgentIds),
          state.selectedAgentId,
          Date.now()
        );
        if (nextId) handlers.handleSelectAgent(nextId);
      } else if (mod && e.shiftKey && e.key === 'C') {
        e.preventDefault();
        useStore.getState().toggleAgentConsole();
      } else if (mod && e.shiftKey && e.key === 'I') {
        e.preventDefault();
        useStore.getState().setInboxCaptureOpen(true);
      }
    };
    // Capture phase, see doubleShift.ts: a terminal swallows the keys between
    // two Shifts before they would bubble here.
    const shiftDown = (e: KeyboardEvent) => {
      if (doubleShift.keydown(e, Date.now())) latest.current.state.setFileSearchOpen(true);
    };
    const shiftUp = (e: KeyboardEvent) => doubleShift.keyup(e, Date.now());
    const pointer = () => doubleShift.reset();
    window.addEventListener('keydown', handler);
    window.addEventListener('keydown', shiftDown, true);
    window.addEventListener('keyup', shiftUp, true);
    window.addEventListener('pointerdown', pointer, true);
    return () => {
      window.removeEventListener('keydown', handler);
      window.removeEventListener('keydown', shiftDown, true);
      window.removeEventListener('keyup', shiftUp, true);
      window.removeEventListener('pointerdown', pointer, true);
    };
  }, [doubleShift]);
}
