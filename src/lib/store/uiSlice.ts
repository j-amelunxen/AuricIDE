import { persistInBackground, withPersistFeedback } from './persistFeedback';
import type { StoreState } from '@/lib/store/types';
import type { StateCreator } from 'zustand';
import type { LogEntry } from '@/lib/terminal/types';
import type { CodeIndexStatus, SymbolResults } from '@/lib/codeNavigation/types';
import { FALLBACK_CRUSH_PROVIDER, type ProviderInfo } from '@/lib/tauri/providers';
import type { SpawnPreset } from '@/lib/agents/spawnDefaults';
import type { WorkTab } from '@/lib/work/tabs';
import {
  loadProjectConfig,
  setProjectConfigValue,
  PROJECT_CONFIG_DEFAULTS,
} from '@/lib/config/projectConfig';
import { normalizeConductorWorkCap } from '@/lib/store/conductor/workCap';

export const MAX_TERMINAL_LOGS = 10_000;

/**
 * The agent settings that belong to the project rather than the machine — they
 * describe this codebase's conventions, not a preference of yours.
 */
export const PROJECT_SCOPED_AGENT_SETTINGS = [
  'agenticCommit',
  'agenticCommitPrompt',
  'branchTicketPattern',
  'commitProviderId',
] as const satisfies readonly (keyof AgentSettings)[];

export interface AgentSettings {
  agenticCommit: boolean;
  agenticCommitPrompt: string;
  branchTicketPattern: string;
  commitProviderId?: string;
}

export interface UISlice {
  terminalLogs: LogEntry[];
  cursorPos: { line: number; col: number };
  commandPaletteOpen: boolean;
  fileSearchOpen: boolean;
  fileSelectorOpen: boolean;
  findInFilesOpen: boolean;
  /** The Find Usages / Go to Declaration answer on show, or null. */
  symbolResults: SymbolResults | null;
  /** The code index scan of the open project, or null when none is open or known. */
  codeIndexStatus: CodeIndexStatus | null;
  /** Auric Atlas is shown beside the editor wherever a code file is open. */
  atlasOpen: boolean;
  spawnDialogOpen: boolean;
  spawnAgentTicketId: string | null;
  spawnAgentGoalId: string | null;
  spawnAgentRepoPath: string | null;
  /** Provider/model/permission pinned by the Quick Access skill that opened
   * the dialog. Null for every other entry point. One field, not three: they
   * always travel together and are always cleared together. */
  spawnAgentPreset: SpawnPreset | null;
  /** The starting state the launch pinned on the "New git worktree" box, or
   * null to let it follow the working directory. A Quick Access skill runs on
   * the repo it was started for and pins it off; every other entry point
   * leaves this null. Cleared with the rest when the dialog closes. */
  spawnAgentWorktree: boolean | null;
  initialAgentTask: string;
  cliConnected: boolean;
  llmConfigured: boolean;
  /** True when a SEPARATE judge model is configured (judge_llm_settings has an
   * api_key). Gates the LLM-judge review — without it a claim stays blocking. */
  judgeLlmConfigured: boolean;
  /** The model that judge would call, so the panel can name it where the
   *  choice is made rather than only in the settings screen that holds it. */
  judgeLlmModel: string | null;
  agentSettings: AgentSettings;
  enableDeepNlp: boolean;
  importSpecDialogOpen: boolean;
  videoImportDialogOpen: boolean;
  /** The Spotlight-style quick-capture overlay for the inbox. */
  inboxCaptureOpen: boolean;
  providers: ProviderInfo[];
  /** Center place: Goals / Tickets / Requirements / Lines. */
  workPlaceOpen: boolean;
  workTab: WorkTab;
  /** Full-area overlay listing every running agent, grouped by project. */
  agentConsoleOpen: boolean;
  /** Full-area overlay for the inbox and every schedule, grouped by project. */
  commandCenterOpen: boolean;
  /** Which group the center is showing. Three states, and they mean different
   * things: `undefined` is every project at once, `null` is the app itself
   * (rows that belong to no project), a string is that one project.
   */
  commandCenterProject: string | null | undefined;
  supervisorProviderChoice: import('@/lib/agents/types').SupervisorProviderChoice | null;

  openSupervisorProviderChoice: (
    candidates: import('@/lib/agents/types').SupervisorCandidateInfo[]
  ) => Promise<string | null>;
  closeSupervisorProviderChoice: () => void;

  setImportSpecDialogOpen: (open: boolean) => void;
  setVideoImportDialogOpen: (open: boolean) => void;
  setInboxCaptureOpen: (open: boolean) => void;
  addTerminalLog: (log: LogEntry) => void;
  clearTerminalLogs: (tab?: string) => void;
  setCursorPos: (line: number, col: number) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setFileSearchOpen: (open: boolean) => void;
  setFileSelectorOpen: (open: boolean) => void;
  setFindInFilesOpen: (open: boolean) => void;
  setSymbolResults: (results: SymbolResults | null) => void;
  setCodeIndexStatus: (status: CodeIndexStatus | null) => void;
  setAtlasOpen: (open: boolean) => void;
  setSpawnDialogOpen: (open: boolean) => void;
  setSpawnAgentTicketId: (id: string | null) => void;
  setSpawnAgentGoalId: (id: string | null) => void;
  setSpawnAgentRepoPath: (path: string | null) => void;
  setSpawnAgentPreset: (preset: SpawnPreset | null) => void;
  setSpawnAgentWorktree: (pinned: boolean | null) => void;
  setInitialAgentTask: (task: string) => void;
  setCliConnected: (connected: boolean) => void;
  setLlmConfigured: (configured: boolean) => void;
  setJudgeLlmConfigured: (configured: boolean) => void;
  setJudgeLlmModel: (model: string | null) => void;
  setEnableDeepNlp: (enabled: boolean) => void;
  updateAgentSettings: (settings: Partial<AgentSettings>) => void;
  /** Replaces the project-scoped agent settings with the ones this project stores. */
  loadProjectAgentSettings: (rootPath: string | null) => Promise<void>;
  setProviders: (providers: ProviderInfo[]) => void;
  openWorkPlace: (tab?: WorkTab) => void;
  closeWorkPlace: () => void;
  setWorkTab: (tab: WorkTab) => void;
  openAgentConsole: () => void;
  closeAgentConsole: () => void;
  toggleAgentConsole: () => void;
  /** Omitting the path opens on "All" — never on whatever was picked last time. */
  openCommandCenter: (projectPath?: string | null) => void;
  closeCommandCenter: () => void;
  selectCommandCenterProject: (projectPath: string | null | undefined) => void;
}

export const createUISlice: StateCreator<StoreState, [], [], UISlice> = (set, get) => ({
  terminalLogs: [],
  cursorPos: { line: 1, col: 1 },
  commandPaletteOpen: false,
  fileSearchOpen: false,
  fileSelectorOpen: false,
  findInFilesOpen: false,
  symbolResults: null,
  codeIndexStatus: null,
  atlasOpen: false,
  spawnDialogOpen: false,
  spawnAgentTicketId: null,
  spawnAgentGoalId: null,
  spawnAgentRepoPath: null,
  spawnAgentPreset: null,
  spawnAgentWorktree: null,
  initialAgentTask: '',
  cliConnected: false,
  llmConfigured: false,
  judgeLlmConfigured: false,
  judgeLlmModel: null,
  enableDeepNlp: false,
  importSpecDialogOpen: false,
  videoImportDialogOpen: false,
  inboxCaptureOpen: false,
  providers: [FALLBACK_CRUSH_PROVIDER],
  workPlaceOpen: false,
  workTab: 'tickets',
  agentConsoleOpen: false,
  commandCenterOpen: false,
  commandCenterProject: undefined,
  supervisorProviderChoice: null,
  agentSettings: {
    agenticCommit: PROJECT_CONFIG_DEFAULTS.agenticCommit,
    agenticCommitPrompt: PROJECT_CONFIG_DEFAULTS.agenticCommitPrompt,
    branchTicketPattern: PROJECT_CONFIG_DEFAULTS.branchTicketPattern,
  },

  addTerminalLog: (log) =>
    set((state) => {
      const logs = [...state.terminalLogs, log];
      return {
        terminalLogs:
          logs.length > MAX_TERMINAL_LOGS ? logs.slice(logs.length - MAX_TERMINAL_LOGS) : logs,
      };
    }),

  clearTerminalLogs: (tab) =>
    set((state) => ({
      terminalLogs: tab ? state.terminalLogs.filter((l) => l.tab !== tab) : [],
    })),

  setCursorPos: (line, col) =>
    set((state) =>
      state.cursorPos.line === line && state.cursorPos.col === col
        ? state
        : { cursorPos: { line, col } }
    ),

  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),

  setFileSearchOpen: (open) => set({ fileSearchOpen: open }),

  setFileSelectorOpen: (open) => set({ fileSelectorOpen: open }),

  setFindInFilesOpen: (open) => set({ findInFilesOpen: open }),
  setSymbolResults: (results) => set({ symbolResults: results }),
  setCodeIndexStatus: (status) => set({ codeIndexStatus: status }),
  setAtlasOpen: (open) => set({ atlasOpen: open }),

  setSpawnDialogOpen: (open) => set({ spawnDialogOpen: open }),

  setSpawnAgentTicketId: (id) => set({ spawnAgentTicketId: id }),

  setSpawnAgentGoalId: (id) => set({ spawnAgentGoalId: id }),

  setSpawnAgentRepoPath: (path) => set({ spawnAgentRepoPath: path }),

  setSpawnAgentPreset: (preset) => set({ spawnAgentPreset: preset }),

  setSpawnAgentWorktree: (pinned) => set({ spawnAgentWorktree: pinned }),

  setInitialAgentTask: (task) => set({ initialAgentTask: task }),

  setCliConnected: (connected) => set({ cliConnected: connected }),

  setLlmConfigured: (configured) => set({ llmConfigured: configured }),
  setJudgeLlmConfigured: (configured) => set({ judgeLlmConfigured: configured }),

  setJudgeLlmModel: (model) => set({ judgeLlmModel: model || null }),

  setEnableDeepNlp: (enabled) => set({ enableDeepNlp: enabled }),

  setImportSpecDialogOpen: (open) => set({ importSpecDialogOpen: open }),
  setVideoImportDialogOpen: (open) => set({ videoImportDialogOpen: open }),
  setInboxCaptureOpen: (open) => set({ inboxCaptureOpen: open }),

  updateAgentSettings: (newSettings) => {
    set((state) => ({
      agentSettings: { ...state.agentSettings, ...newSettings },
    }));

    // Persist the ones that describe this codebase — how its branches name
    // tickets, how its commits get written.
    const rootPath = get().rootPath;
    if (!rootPath) return;
    for (const key of PROJECT_SCOPED_AGENT_SETTINGS) {
      const value = newSettings[key];
      if (value === undefined) continue;
      // Not awaited: the toggle moves at once and the value is live in the
      // store either way; a write that fails says so.
      persistInBackground(
        withPersistFeedback(get(), 'the project setting', () =>
          setProjectConfigValue(rootPath, key, value as never)
        )
      );
    }
  },

  loadProjectAgentSettings: async (rootPath) => {
    const stored = await loadProjectConfig(rootPath ?? '');
    set((state) => ({
      agentSettings: {
        ...state.agentSettings,
        agenticCommit: stored.agenticCommit,
        agenticCommitPrompt: stored.agenticCommitPrompt,
        branchTicketPattern: stored.branchTicketPattern,
        commitProviderId: stored.commitProviderId || undefined,
      },
      // Live in another slice but are loaded here, so one read of the project
      // config restores everything it holds.
      conductorProviderId: stored.conductorProviderId || null,
      conductorJudgeForm: stored.conductorJudgeForm === 'agent' ? 'agent' : 'llm',
      conductorJudgeProviderId: stored.conductorJudgeProviderId || null,
      conductorJudgeModel: stored.conductorJudgeModel || null,
      conductorWorkCap: normalizeConductorWorkCap(
        stored.conductorWorkCap ? Number(stored.conductorWorkCap) : null
      ),
    }));
  },

  setProviders: (providers) => set({ providers }),

  openWorkPlace: (tab) =>
    set((state) => ({
      workPlaceOpen: true,
      workTab: tab ?? state.workTab,
    })),

  closeWorkPlace: () => set({ workPlaceOpen: false }),

  setWorkTab: (tab) => set({ workTab: tab, workPlaceOpen: true }),

  openAgentConsole: () => set({ agentConsoleOpen: true }),
  closeAgentConsole: () => set({ agentConsoleOpen: false }),
  toggleAgentConsole: () => set((state) => ({ agentConsoleOpen: !state.agentConsoleOpen })),

  // The selection is always written, including back to undefined: a header
  // button that says "Command Center" must not reopen on the project someone
  // drilled into an hour ago.
  // The Agent Console shares the overlay layer and is mounted after this, so
  // it would paint over a center opened underneath it; the palette command
  // would look dead and Esc would close the overlay nobody can see.
  openCommandCenter: (projectPath) =>
    set({ commandCenterOpen: true, commandCenterProject: projectPath, agentConsoleOpen: false }),

  // Closing keeps the selection — nothing reads it while closed, and opening
  // decides it afresh anyway.
  closeCommandCenter: () => set({ commandCenterOpen: false }),

  selectCommandCenterProject: (projectPath) => set({ commandCenterProject: projectPath }),

  openSupervisorProviderChoice: (candidates) =>
    new Promise((resolve) => {
      set({
        supervisorProviderChoice: {
          candidates,
          resolve: (providerId) => {
            set({ supervisorProviderChoice: null });
            resolve(providerId);
          },
        },
      });
    }),

  closeSupervisorProviderChoice: () => {
    const current = get().supervisorProviderChoice;
    if (current) {
      current.resolve(null);
    }
    set({ supervisorProviderChoice: null });
  },
});
