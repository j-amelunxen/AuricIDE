import { useCallback, useState } from 'react';
import { useStore } from '@/lib/store';
import { FALLBACK_CRUSH_PROVIDER, type ProviderInfo } from '@/lib/tauri/providers';
import { type ProjectFileInfo } from '@/lib/tauri/fs';
import type { FileTreeNode } from '@/lib/explorer/fileTree';
import { type MindmapData } from '@/lib/mindmap/mindmapParser';
import type { AgentInfo } from '@/lib/agents/types';
import type { BottomTab } from '@/lib/ide/types';
import { usePendingJump } from './ide/usePendingJump';
import type { ExtraTerminal } from '@/lib/terminal/types';
import type { SettingsCategory } from '@/lib/settings/types';

/**
 * The page-level state `Home` renders from. Everything selected here re-renders
 * the whole page when it changes, so fields that change constantly and are
 * displayed by one panel only — agents, the file tree, per-repo git state,
 * diagnostics, the cursor — are deliberately not selected here. The panels that
 * show them select them themselves; handlers reach them through
 * `useLiveIDEState` (`ide/liveIDEState.ts`).
 */
export function useIDEState() {
  const [activeActivity, setActiveActivityRaw] = useState('explorer');
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  // Every way of naming an activity (rail, shortcut, command palette) means
  // "show me that panel", so it unfolds a sidebar the user had folded away.
  // Only a click on the already-active rail icon folds it (`activityClick`).
  const setActiveActivity = useCallback((id: string) => {
    setActiveActivityRaw(id);
    setLeftCollapsed(false);
  }, []);
  const [editorContent, setEditorContent] = useState('');
  const [imageData, setImageData] = useState<string | null>(null);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [pdfData, setPdfData] = useState<string | null>(null);
  const [mindmapData, setMindmapData] = useState<MindmapData | null>(null);
  const [bottomCollapsed, setBottomCollapsed] = useState(true);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [fullscreenAgent, setFullscreenAgent] = useState<AgentInfo | null>(null);
  // The file `editorContent` was read from. It stays the last file's while the
  // file of a newly shown tab loads, which is how the editor knows that time.
  const [editorContentPath, setEditorContentPath] = useState<string | null>(null);
  const [linkGraphModalOpen, setLinkGraphModalOpen] = useState(false);
  const [bottomTab, setBottomTab] = useState<BottomTab>('terminal');
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsInitialCategory, setSettingsInitialCategory] = useState<
    SettingsCategory | undefined
  >(undefined);

  // Store Selectors
  const workPlaceOpen = useStore((s) => s.workPlaceOpen);
  const rootPath = useStore((s) => s.rootPath);
  const setRootPath = useStore((s) => s.setRootPath);
  const setFileTree = useStore((s) => s.setFileTree);
  const setDirectoryChildren = useStore((s) => s.setDirectoryChildren);
  const selectedPath = useStore((s) => s.selectedPath);
  const selectFile = useStore((s) => s.selectFile);
  const toggleExpand = useStore((s) => s.toggleExpand);
  const closeProject = useStore((s) => s.closeProject);
  const openTabs = useStore((s) => s.openTabs);
  const activeTabId = useStore((s) => s.activeTabId);
  const { pendingJump, jumpTo, finishJump } = usePendingJump(activeTabId);
  const scrollToLine = useCallback(
    (line: number) => {
      const path = useStore.getState().activeTabId;
      if (path) jumpTo({ path, line });
    },
    [jumpTo]
  );
  const openTab = useStore((s) => s.openTab);
  const closeTab = useStore((s) => s.closeTab);
  const closeOtherTabs = useStore((s) => s.closeOtherTabs);
  const closeAllTabs = useStore((s) => s.closeAllTabs);
  const closeTabsToRight = useStore((s) => s.closeTabsToRight);
  const setActiveTab = useStore((s) => s.setActiveTab);
  const markDirty = useStore((s) => s.markDirty);
  const renamePath = useStore((s) => s.renamePath);
  const showToast = useStore((s) => s.showToast);
  const repos = useStore((s) => s.repos);
  const activeRepoPath = useStore((s) => s.activeRepoPath);
  const setCommitMessage = useStore((s) => s.setCommitMessage);
  const stageFile = useStore((s) => s.stageFile);
  const unstageFile = useStore((s) => s.unstageFile);
  const stageAll = useStore((s) => s.stageAll);
  const unstageAll = useStore((s) => s.unstageAll);
  const commit = useStore((s) => s.commit);
  const push = useStore((s) => s.push);
  const spawnNewAgent = useStore((s) => s.spawnNewAgent);
  const killRunningAgent = useStore((s) => s.killRunningAgent);
  const updateAgentStatus = useStore((s) => s.updateAgentStatus);
  const appendAgentLog = useStore((s) => s.appendAgentLog);
  const selectedAgentId = useStore((s) => s.selectedAgentId);
  const selectAgent = useStore((s) => s.selectAgent);
  const loadInterruptedAgents = useStore((s) => s.loadInterruptedAgents);
  const resumeInterruptedAgent = useStore((s) => s.resumeInterruptedAgent);
  const discardInterruptedAgent = useStore((s) => s.discardInterruptedAgent);
  const renameRunningAgent = useStore((s) => s.renameRunningAgent);
  const dismissFinishedAgent = useStore((s) => s.dismissFinishedAgent);
  const toggleAgentRepoCollapsed = useStore((s) => s.toggleAgentRepoCollapsed);
  const retryFailedAgent = useStore((s) => s.retryFailedAgent);
  const setAgentColor = useStore((s) => s.setAgentColor);
  const setAgentMinimized = useStore((s) => s.setAgentMinimized);
  const canvasNodes = useStore((s) => s.canvasNodes);
  const canvasEdges = useStore((s) => s.canvasEdges);
  const setCanvasData = useStore((s) => s.setCanvasData);
  const addTerminalLog = useStore((s) => s.addTerminalLog);
  const clearTerminalLogs = useStore((s) => s.clearTerminalLogs);
  const setCursorPos = useStore((s) => s.setCursorPos);
  const commandPaletteOpen = useStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useStore((s) => s.setCommandPaletteOpen);
  const fileSearchOpen = useStore((s) => s.fileSearchOpen);
  const setFileSearchOpen = useStore((s) => s.setFileSearchOpen);
  const fileSelectorOpen = useStore((s) => s.fileSelectorOpen);
  const setFileSelectorOpen = useStore((s) => s.setFileSelectorOpen);
  const findInFilesOpen = useStore((s) => s.findInFilesOpen);
  const setFindInFilesOpen = useStore((s) => s.setFindInFilesOpen);
  const symbolResults = useStore((s) => s.symbolResults);
  const setSymbolResults = useStore((s) => s.setSymbolResults);
  const spawnDialogOpen = useStore((s) => s.spawnDialogOpen);
  const setSpawnDialogOpen = useStore((s) => s.setSpawnDialogOpen);
  const importSpecDialogOpen = useStore((s) => s.importSpecDialogOpen);
  const setImportSpecDialogOpen = useStore((s) => s.setImportSpecDialogOpen);
  const setVideoImportDialogOpen = useStore((s) => s.setVideoImportDialogOpen);
  const initialAgentTask = useStore((s) => s.initialAgentTask);
  const setInitialAgentTask = useStore((s) => s.setInitialAgentTask);
  const cliConnected = useStore((s) => s.cliConnected);
  const setCliConnected = useStore((s) => s.setCliConnected);
  const llmConfigured = useStore((s) => s.llmConfigured);
  const setLlmConfigured = useStore((s) => s.setLlmConfigured);
  const judgeLlmConfigured = useStore((s) => s.judgeLlmConfigured);
  const setJudgeLlmConfigured = useStore((s) => s.setJudgeLlmConfigured);
  const setJudgeLlmModel = useStore((s) => s.setJudgeLlmModel);
  const agentSettings = useStore((s) => s.agentSettings);
  const updateAgentSettings = useStore((s) => s.updateAgentSettings);
  const recentProjects = useStore((s) => s.recentProjects);
  const addRecentProject = useStore((s) => s.addRecentProject);
  const removeRecentProject = useStore((s) => s.removeRecentProject);
  const loadRecentProjects = useStore((s) => s.loadRecentProjects);
  const starredProjects = useStore((s) => s.starredProjects);
  const toggleStarredProject = useStore((s) => s.toggleStarredProject);
  const loadStarredProjects = useStore((s) => s.loadStarredProjects);
  const loadRecentCommands = useStore((s) => s.loadRecentCommands);
  const loadSkillCombos = useStore((s) => s.loadSkillCombos);
  const loadCustomSlashCommands = useStore((s) => s.loadCustomSlashCommands);
  const loadBlueprintServerUrl = useStore((s) => s.loadBlueprintServerUrl);
  const setBlueprintsGalleryOpen = useStore((s) => s.setBlueprintsGalleryOpen);
  const loadBlueprints = useStore((s) => s.loadBlueprints);
  const resetBlueprintsInMemory = useStore((s) => s.resetBlueprintsInMemory);
  const setRequirementsModalOpen = useStore((s) => s.setRequirementsModalOpen);
  const loadRequirements = useStore((s) => s.loadRequirements);
  const resetRequirementsInMemory = useStore((s) => s.resetRequirementsInMemory);
  const loadExcalidrawSpecLinks = useStore((s) => s.loadExcalidrawSpecLinks);
  const resetExcalidrawInMemory = useStore((s) => s.resetExcalidrawInMemory);
  const initProjectDb = useStore((s) => s.initProjectDb);
  const closeProjectDb = useStore((s) => s.closeProjectDb);
  const setAllFiles = useStore((s) => s.setAllFiles);
  const updateFileInIndex = useStore((s) => s.updateFileInIndex);
  const bulkUpdateFilesInIndex = useStore((s) => s.bulkUpdateFilesInIndex);
  const clearEntityIndex = useStore((s) => s.clearEntityIndex);
  const clearLinkIndex = useStore((s) => s.clearLinkIndex);
  const getDiagnosticCounts = useStore((s) => s.getDiagnosticCounts);
  const setPmModalOpen = useStore((s) => s.setPmModalOpen);
  const setPmSelectedEpicId = useStore((s) => s.setPmSelectedEpicId);
  const setPmSelectedTicketId = useStore((s) => s.setPmSelectedTicketId);
  const loadPmData = useStore((s) => s.loadPmData);
  const loadGoals = useStore((s) => s.loadGoals);
  const resetPmInMemory = useStore((s) => s.resetPmInMemory);
  const resetGoalsInMemory = useStore((s) => s.resetGoalsInMemory);
  const refreshPmData = useStore((s) => s.refreshPmData);
  const addTicket = useStore((s) => s.addTicket);
  const addDependency = useStore((s) => s.addDependency);
  const savePmData = useStore((s) => s.savePmData);
  const providers = useStore((s) => s.providers);
  const setProviders = useStore((s) => s.setProviders);
  const setSpawnAgentTicketId = useStore((s) => s.setSpawnAgentTicketId);
  const spawnAgentTicketId = useStore((s) => s.spawnAgentTicketId);
  const setSpawnAgentGoalId = useStore((s) => s.setSpawnAgentGoalId);
  const spawnAgentGoalId = useStore((s) => s.spawnAgentGoalId);
  const setSpawnAgentRepoPath = useStore((s) => s.setSpawnAgentRepoPath);
  const spawnAgentRepoPath = useStore((s) => s.spawnAgentRepoPath);
  const setSpawnAgentPreset = useStore((s) => s.setSpawnAgentPreset);
  const spawnAgentPreset = useStore((s) => s.spawnAgentPreset);
  const setSpawnAgentWorktree = useStore((s) => s.setSpawnAgentWorktree);
  const spawnAgentWorktree = useStore((s) => s.spawnAgentWorktree);
  const setDiffTab = useStore((s) => s.setDiffTab);
  const resetGitInMemory = useStore((s) => s.resetGitInMemory);
  const resetReviewInMemory = useStore((s) => s.resetReviewInMemory);
  const resetMergeInMemory = useStore((s) => s.resetMergeInMemory);
  const scratchDir = useStore((s) => s.scratchDir);
  const scratches = useStore((s) => s.scratches);
  const notificationsUnreadCount = useStore((s) => s.notificationsUnreadCount);
  const scratchStatus = useStore((s) => s.scratchStatus);
  const initScratches = useStore((s) => s.initScratches);
  const refreshScratches = useStore((s) => s.refreshScratches);

  // Obsidian Canvas
  const ocNodes = useStore((s) => s.ocNodes);
  const ocEdges = useStore((s) => s.ocEdges);
  const setObsidianCanvasData = useStore((s) => s.setObsidianCanvasData);
  const updateOcNode = useStore((s) => s.updateOcNode);
  const addOcNode = useStore((s) => s.addOcNode);
  const updateOcNodeSize = useStore((s) => s.updateOcNodeSize);
  const updateOcNodeColor = useStore((s) => s.updateOcNodeColor);

  const canvasContextMenu = useStore((s) => s.canvasContextMenu);
  const setCanvasContextMenu = useStore((s) => s.setCanvasContextMenu);

  const [defaultProvider, setDefaultProvider] = useState<ProviderInfo>(FALLBACK_CRUSH_PROVIDER);
  const [projectFilesInfo, setProjectFilesInfo] = useState<ProjectFileInfo[]>([]);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    node: FileTreeNode;
  } | null>(null);
  const [newItemModal, setNewItemModal] = useState<{
    type: 'file' | 'folder';
    parentDir: string;
  } | null>(null);
  const [renameDialog, setRenameDialog] = useState<{
    path: string;
    oldName: string;
    isDirectory: boolean;
  } | null>(null);
  // Explorer multi-select: `selectedPaths` is the full selection set,
  // `selectionAnchor` is where the last plain/ctrl click landed — the pivot
  // shift-range selection measures from.
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [selectionAnchor, setSelectionAnchor] = useState<string | null>(null);
  const [extraTerminals, setExtraTerminals] = useState<ExtraTerminal[]>([]);
  const [diagramDialogFolder, setDiagramDialogFolder] = useState<string | null>(null);
  const canvasTicketCreate = useStore((s) => s.canvasTicketCreate);
  const setCanvasTicketCreate = useStore((s) => s.setCanvasTicketCreate);
  const fileTicketCreate = useStore((s) => s.fileTicketCreate);
  const setFileTicketCreate = useStore((s) => s.setFileTicketCreate);

  // The one value the page needs from the tickets, selected on its own: the
  // ticket list changes with every MCP write an agent makes.
  const ticketCwd = useStore((s) =>
    spawnAgentTicketId
      ? s.pmDraftTickets.find((t) => t.id === spawnAgentTicketId)?.workingDirectory
      : undefined
  );

  return {
    activeActivity,
    setActiveActivity,
    leftCollapsed,
    setLeftCollapsed,
    workPlaceOpen,
    editorContent,
    setEditorContent,
    imageData,
    setImageData,
    videoSrc,
    setVideoSrc,
    pdfData,
    setPdfData,
    mindmapData,
    setMindmapData,
    bottomCollapsed,
    setBottomCollapsed,
    rightCollapsed,
    setRightCollapsed,
    fullscreenAgent,
    setFullscreenAgent,
    editorContentPath,
    setEditorContentPath,
    pendingJump,
    jumpTo,
    finishJump,
    scrollToLine,
    linkGraphModalOpen,
    setLinkGraphModalOpen,
    bottomTab,
    setBottomTab,
    settingsModalOpen,
    setSettingsModalOpen,
    settingsInitialCategory,
    setSettingsInitialCategory,
    rootPath,
    setRootPath,
    setFileTree,
    setDirectoryChildren,
    selectedPath,
    selectFile,
    toggleExpand,
    closeProject,
    openTabs,
    activeTabId,
    openTab,
    closeTab,
    closeOtherTabs,
    closeAllTabs,
    closeTabsToRight,
    setActiveTab,
    markDirty,
    renamePath,
    showToast,
    repos,
    activeRepoPath,
    setCommitMessage,
    stageFile,
    unstageFile,
    stageAll,
    unstageAll,
    commit,
    push,
    spawnNewAgent,
    killRunningAgent,
    updateAgentStatus,
    appendAgentLog,
    selectedAgentId,
    selectAgent,
    loadInterruptedAgents,
    resumeInterruptedAgent,
    discardInterruptedAgent,
    setAgentMinimized,
    renameRunningAgent,
    dismissFinishedAgent,
    toggleAgentRepoCollapsed,
    retryFailedAgent,
    setAgentColor,
    canvasNodes,
    canvasEdges,
    setCanvasData,
    addTerminalLog,
    clearTerminalLogs,
    setCursorPos,
    commandPaletteOpen,
    setCommandPaletteOpen,
    fileSearchOpen,
    setFileSearchOpen,
    fileSelectorOpen,
    setFileSelectorOpen,
    findInFilesOpen,
    setFindInFilesOpen,
    symbolResults,
    setSymbolResults,
    spawnDialogOpen,
    setSpawnDialogOpen,
    importSpecDialogOpen,
    setImportSpecDialogOpen,
    setVideoImportDialogOpen,
    initialAgentTask,
    setInitialAgentTask,
    cliConnected,
    setCliConnected,
    llmConfigured,
    setLlmConfigured,
    judgeLlmConfigured,
    setJudgeLlmConfigured,
    setJudgeLlmModel,
    agentSettings,
    updateAgentSettings,
    recentProjects,
    addRecentProject,
    removeRecentProject,
    loadRecentProjects,
    starredProjects,
    toggleStarredProject,
    loadStarredProjects,
    loadRecentCommands,
    loadSkillCombos,
    loadCustomSlashCommands,
    loadBlueprintServerUrl,
    setBlueprintsGalleryOpen,
    loadBlueprints,
    initProjectDb,
    closeProjectDb,
    setAllFiles,
    updateFileInIndex,
    bulkUpdateFilesInIndex,
    clearEntityIndex,
    clearLinkIndex,
    getDiagnosticCounts,
    setPmModalOpen,
    loadPmData,
    loadGoals,
    resetPmInMemory,
    resetGoalsInMemory,
    refreshPmData,
    resetBlueprintsInMemory,
    setRequirementsModalOpen,
    loadRequirements,
    loadExcalidrawSpecLinks,
    resetExcalidrawInMemory,
    resetRequirementsInMemory,
    providers,
    setProviders,
    setSpawnAgentTicketId,
    spawnAgentTicketId,
    setSpawnAgentGoalId,
    spawnAgentGoalId,
    setSpawnAgentRepoPath,
    spawnAgentRepoPath,
    setSpawnAgentPreset,
    spawnAgentPreset,
    setSpawnAgentWorktree,
    spawnAgentWorktree,
    setDiffTab,
    resetGitInMemory,
    resetReviewInMemory,
    resetMergeInMemory,
    scratchDir,
    scratches,
    notificationsUnreadCount,
    scratchStatus,
    initScratches,
    refreshScratches,
    defaultProvider,
    setDefaultProvider,
    projectFilesInfo,
    setProjectFilesInfo,
    contextMenu,
    setContextMenu,
    newItemModal,
    setNewItemModal,
    renameDialog,
    setRenameDialog,
    selectedPaths,
    setSelectedPaths,
    selectionAnchor,
    setSelectionAnchor,
    extraTerminals,
    setExtraTerminals,
    diagramDialogFolder,
    setDiagramDialogFolder,
    ticketCwd,
    ocNodes,
    ocEdges,
    setObsidianCanvasData,
    updateOcNode,
    addOcNode,
    updateOcNodeSize,
    updateOcNodeColor,
    canvasContextMenu,
    setCanvasContextMenu,
    setPmSelectedEpicId,
    setPmSelectedTicketId,
    addTicket,
    addDependency,
    savePmData,
    canvasTicketCreate,
    setCanvasTicketCreate,
    fileTicketCreate,
    setFileTicketCreate,
  };
}
