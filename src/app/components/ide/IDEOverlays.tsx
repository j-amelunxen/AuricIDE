'use client';

import dynamic from 'next/dynamic';
import { memo, useEffect } from 'react';
import { CommandPalette } from '@/app/components/ide/CommandPalette';
import { ContextMenu } from '@/app/components/ui/ContextMenu';
import type { ContextMenuOption } from '@/lib/ui/contextMenu';
import { NewItemModal } from '@/app/components/explorer/NewItemModal';
import { RenameItemModal } from '@/app/components/explorer/RenameItemModal';
import { FileSearch } from '@/app/components/ide/FileSearch';
import { FileSelector } from '@/app/components/ide/FileSelector';
import { FindInFilesModal } from '@/app/components/ide/FindInFilesModal';
import { SymbolResultsModal } from '@/app/components/ide/SymbolResultsModal';
import type { SymbolResults } from '@/lib/codeNavigation/types';
import type { FileLocation } from '@/lib/ide/types';
import { SettingsModal } from '@/app/components/ide/SettingsModal';
import type { SettingsCategory } from '@/lib/settings/types';
import { SpawnAgentDialog } from '@/app/components/agents/SpawnAgentDialog';
import { useStore } from '@/lib/store';
import { ImportSpecDialog } from '@/app/components/agents/ImportSpecDialog';
import { GenerateDiagramDialog } from '@/app/components/agents/GenerateDiagramDialog';
import { AgentTerminalModal } from '@/app/components/agents/AgentTerminalModal';
import { AgentWindowHostBridge } from '@/app/components/agents/AgentWindowHostBridge';
import { BlueprintsGallery } from '@/app/components/blueprints/BlueprintsGallery';

const LinkGraphModal = dynamic(
  () => import('@/app/components/graph/LinkGraphModal').then((m) => m.LinkGraphModal),
  { ssr: false }
);
import { AgentConsole } from '@/app/components/console/AgentConsole';
import { PerformanceMonitor } from '@/app/components/dev/PerformanceMonitor';
import type { FileTreeNode } from '@/lib/explorer/fileTree';
import { type ProjectFileInfo } from '@/lib/tauri/fs';
import type { AgentInfo, AgentConfig } from '@/lib/agents/types';
import { type Command } from '@/lib/commands/registry';
import { type SpawnPreset } from '@/lib/agents/spawnDefaults';
import { VideoImportDialog } from '@/app/components/videoImport/VideoImportDialog';
import { InboxCaptureOverlay } from '@/app/components/inbox/InboxCaptureOverlay';
import { CommandCenter } from '@/app/components/notifications/CommandCenter';
import { SupervisorProviderModal } from '@/app/components/cockpit/SupervisorProviderModal';

interface IDEOverlaysProps {
  // Modals state
  spawnDialogOpen: boolean;
  setSpawnDialogOpen: (open: boolean) => void;
  initialAgentTask: string;
  setInitialAgentTask: (task: string) => void;
  spawnAgentTicketId: string | null;
  setSpawnAgentTicketId: (id: string | null) => void;
  spawnAgentGoalId: string | null;
  setSpawnAgentGoalId: (id: string | null) => void;
  spawnAgentRepoPath: string | null;
  setSpawnAgentRepoPath: (path: string | null) => void;
  spawnAgentPreset: SpawnPreset | null;
  setSpawnAgentPreset: (preset: SpawnPreset | null) => void;
  spawnAgentWorktree: boolean | null;
  setSpawnAgentWorktree: (pinned: boolean | null) => void;
  handleSpawnNewAgent: (config: AgentConfig) => Promise<void>;
  rootPath: string | null;
  recentProjects: { name: string; path: string }[];

  importSpecDialogOpen: boolean;
  setImportSpecDialogOpen: (open: boolean) => void;

  diagramDialogFolder: string | null;
  setDiagramDialogFolder: (folder: string | null) => void;

  fullscreenAgent: AgentInfo | null;
  setFullscreenAgent: (agent: AgentInfo | null) => void;
  handleSelectionSpawn: (selection: string) => void;
  /** Opens an agent's full terminal — selects it and fullscreens its output.
   * Used by the Agent Console to jump from a card into its terminal. */
  handleSelectAgent: (agentId: string | null) => void;

  linkGraphModalOpen: boolean;
  setLinkGraphModalOpen: (open: boolean) => void;
  handleFileSelect: (path: string) => void;

  settingsModalOpen: boolean;
  setSettingsModalOpen: (open: boolean) => void;
  settingsInitialCategory?: SettingsCategory;
  setSettingsInitialCategory: (category: SettingsCategory | undefined) => void;

  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  commands: Command[];
  handleCommandExecute: (cmdId: string) => void;
  /** Opens (or switches to) a project — the Command Center's `run-conductor`
   * button needs it for a run aimed at a project other than the open one. */
  handleOpenRecent: (path: string) => Promise<void>;

  contextMenu: { x: number; y: number; node: FileTreeNode } | null;
  setContextMenu: (menu: { x: number; y: number; node: FileTreeNode } | null) => void;
  contextMenuOptions: ContextMenuOption[];

  newItemModal: { type: 'file' | 'folder'; parentDir: string } | null;
  setNewItemModal: (modal: { type: 'file' | 'folder'; parentDir: string } | null) => void;
  handleCreateNewItem: (name: string) => void;

  renameDialog: { path: string; oldName: string; isDirectory: boolean } | null;
  setRenameDialog: (dialog: { path: string; oldName: string; isDirectory: boolean } | null) => void;
  handleRenameConfirm: (name: string) => void;

  fileSearchOpen: boolean;
  setFileSearchOpen: (open: boolean) => void;

  findInFilesOpen: boolean;
  setFindInFilesOpen: (open: boolean) => void;
  symbolResults: SymbolResults | null;
  setSymbolResults: (results: SymbolResults | null) => void;
  openLocation: (location: FileLocation) => void;

  projectFilesInfo: ProjectFileInfo[];
  fileSelectorOpen: boolean;
  setFileSelectorOpen: (open: boolean) => void;

  ticketCwd?: string;
}

/** Stable empty list, so the selector below does not hand back a new array. */
const NO_AGENTS: AgentInfo[] = [];

export const IDEOverlays = memo(function IDEOverlays({
  spawnDialogOpen,
  setSpawnDialogOpen,
  initialAgentTask,
  setInitialAgentTask,
  spawnAgentTicketId,
  setSpawnAgentTicketId,
  spawnAgentGoalId,
  setSpawnAgentGoalId,
  spawnAgentRepoPath,
  setSpawnAgentRepoPath,
  spawnAgentPreset,
  spawnAgentWorktree,
  setSpawnAgentWorktree,
  setSpawnAgentPreset,
  handleSpawnNewAgent,
  rootPath,
  recentProjects,
  importSpecDialogOpen,
  setImportSpecDialogOpen,
  diagramDialogFolder,
  setDiagramDialogFolder,
  fullscreenAgent,
  setFullscreenAgent,
  handleSelectionSpawn,
  handleSelectAgent,
  linkGraphModalOpen,
  setLinkGraphModalOpen,
  handleFileSelect,
  settingsModalOpen,
  setSettingsModalOpen,
  settingsInitialCategory,
  setSettingsInitialCategory,
  commandPaletteOpen,
  setCommandPaletteOpen,
  commands,
  handleCommandExecute,
  handleOpenRecent,
  contextMenu,
  setContextMenu,
  contextMenuOptions,
  newItemModal,
  setNewItemModal,
  handleCreateNewItem,
  renameDialog,
  setRenameDialog,
  handleRenameConfirm,
  fileSearchOpen,
  setFileSearchOpen,
  findInFilesOpen,
  setFindInFilesOpen,
  symbolResults,
  setSymbolResults,
  openLocation,
  projectFilesInfo,
  fileSelectorOpen,
  setFileSelectorOpen,
  ticketCwd,
}: IDEOverlaysProps) {
  const goalsDraft = useStore((s) => s.goalsDraft);
  const projectFiles = useStore((s) => s.allFilePaths);
  // The terminal modal only uses the list while an agent is open full-screen
  // (it renders nothing otherwise), so only then does this subscribe to it.
  // Detached means one place: while the agent window is open the terminals
  // live there, and the modal stays away whatever asks for it.
  const agentWindowOpen = useStore((s) => s.agentWindowOpen);
  const terminalAgent = agentWindowOpen ? null : fullscreenAgent;
  const activeAgents = useStore((s) => (terminalAgent ? s.agents : NO_AGENTS));
  const recentCommandIds = useStore((s) => s.recentCommandIds);
  const promptHistory = useStore((s) => s.promptHistory);
  const loadPromptHistory = useStore((s) => s.loadPromptHistory);
  const killRunningAgent = useStore((s) => s.killRunningAgent);
  const dismissFinishedAgent = useStore((s) => s.dismissFinishedAgent);
  const supervisorProviderChoice = useStore((s) => s.supervisorProviderChoice);
  const closeSupervisorProviderChoice = useStore((s) => s.closeSupervisorProviderChoice);

  // One source of truth: the repo the dialog targets and the repo whose prompt
  // history it recalls have to be the same path. Quick Access and ticket
  // launches both aim at a repo that is not the open project, and offering
  // prompts from a project the agent will never run in is worse than none.
  const spawnRepoPath = spawnAgentRepoPath || ticketCwd || rootPath || '';

  // Refresh on every open: the dialog is reachable from many entry points and
  // an agent may have been started from any of them since the last look. No
  // truthiness guard on the path — loadPromptHistory clears the list for an
  // empty one, which is exactly right on the welcome screen.
  useEffect(() => {
    if (!spawnDialogOpen) return;
    void loadPromptHistory(spawnRepoPath);
  }, [spawnDialogOpen, spawnRepoPath, loadPromptHistory]);

  return (
    <>
      <SpawnAgentDialog
        isOpen={spawnDialogOpen}
        onClose={() => {
          setSpawnDialogOpen(false);
          setInitialAgentTask('');
          setSpawnAgentTicketId(null);
          setSpawnAgentGoalId(null);
          setSpawnAgentRepoPath(null);
          setSpawnAgentPreset(null);
          setSpawnAgentWorktree(null);
        }}
        onSpawn={handleSpawnNewAgent}
        initialTask={initialAgentTask}
        spawnedByTicketId={spawnAgentTicketId}
        initialRepoPath={spawnRepoPath}
        presetDefaults={spawnAgentPreset}
        worktreeDefault={spawnAgentWorktree}
        recentPaths={recentProjects.map((p) => p.path)}
        goals={goalsDraft}
        initialGoalId={spawnAgentGoalId}
        promptHistory={promptHistory}
      />
      <ImportSpecDialog
        isOpen={importSpecDialogOpen}
        onClose={() => setImportSpecDialogOpen(false)}
        onSpawn={handleSpawnNewAgent}
        workingDirectory={rootPath || ''}
      />
      <VideoImportDialog />
      <InboxCaptureOverlay />
      <GenerateDiagramDialog
        isOpen={diagramDialogFolder !== null}
        onClose={() => setDiagramDialogFolder(null)}
        onGenerate={handleSpawnNewAgent}
        folderPath={diagramDialogFolder ?? ''}
      />
      {linkGraphModalOpen && (
        <LinkGraphModal
          isOpen={linkGraphModalOpen}
          onClose={() => setLinkGraphModalOpen(false)}
          onFileSelect={handleFileSelect}
        />
      )}
      <BlueprintsGallery />
      {/* Command Center, Agent Console and the terminal all share the
          z-[var(--z-tool)] layer, so DOM order — not z-index — decides which
          one paints on top. The center comes first so the console can open
          over it; the console comes before the terminal because the terminal
          has to win, or "Open terminal" from a card opens a modal buried
          behind the still full-screen console, with Esc answered by the
          console instead. */}
      <CommandCenter onRunCommand={handleCommandExecute} onOpenProject={handleOpenRecent} />
      <AgentConsole onOpenTerminal={handleSelectAgent} />
      <AgentWindowHostBridge setFullscreenAgent={setFullscreenAgent} />
      <AgentTerminalModal
        agent={terminalAgent}
        agents={activeAgents}
        onSwitchAgent={setFullscreenAgent}
        onClose={() => setFullscreenAgent(null)}
        onSelectionSpawn={handleSelectionSpawn}
        onKill={killRunningAgent}
        onDismiss={dismissFinishedAgent}
      />
      <SettingsModal
        isOpen={settingsModalOpen}
        initialCategory={settingsInitialCategory}
        onClose={() => {
          setSettingsModalOpen(false);
          setSettingsInitialCategory(undefined);
        }}
      />
      {commandPaletteOpen && (
        <CommandPalette
          commands={commands}
          isOpen
          recentIds={recentCommandIds}
          hasProject={Boolean(rootPath)}
          onClose={() => setCommandPaletteOpen(false)}
          onExecute={handleCommandExecute}
        />
      )}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          options={contextMenuOptions}
          onClose={() => setContextMenu(null)}
          capturePreviewClicks
        />
      )}
      {newItemModal && (
        <NewItemModal
          type={newItemModal.type}
          onConfirm={handleCreateNewItem}
          onCancel={() => setNewItemModal(null)}
        />
      )}
      {renameDialog && (
        <RenameItemModal
          oldName={renameDialog.oldName}
          isDirectory={renameDialog.isDirectory}
          onConfirm={handleRenameConfirm}
          onCancel={() => setRenameDialog(null)}
        />
      )}
      <FileSearch
        files={projectFiles}
        isOpen={fileSearchOpen}
        onClose={() => setFileSearchOpen(false)}
        onSelect={(path) => {
          handleFileSelect(path);
          setFileSearchOpen(false);
        }}
        rootPath={rootPath}
      />
      <FileSelector
        files={projectFilesInfo}
        isOpen={fileSelectorOpen}
        onClose={() => setFileSelectorOpen(false)}
        rootPath={rootPath}
      />
      <FindInFilesModal
        isOpen={findInFilesOpen}
        onClose={() => setFindInFilesOpen(false)}
        onNavigate={openLocation}
        rootPath={rootPath}
      />
      <SymbolResultsModal
        results={symbolResults}
        onClose={() => setSymbolResults(null)}
        onNavigate={openLocation}
        rootPath={rootPath}
      />
      <SupervisorProviderModal
        choice={supervisorProviderChoice}
        onClose={closeSupervisorProviderChoice}
      />
      <PerformanceMonitor />
    </>
  );
});
