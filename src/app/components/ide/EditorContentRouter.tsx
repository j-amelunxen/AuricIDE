import dynamic from 'next/dynamic';
import type { DiffTabState } from '@/lib/git/diffTab';
import type { useIDEState } from '@/lib/hooks/useIDEState';
import type { useIDEHandlers } from '@/lib/hooks/useIDEHandlers';
import { DiffViewer } from '../editor/DiffViewer';
import { GitGraphView } from '../git/graph/GitGraphView';
import { MergeView } from '../git/merge/MergeView';
import { repoPathFromGraphTabId } from '@/lib/git/graphTabId';
import { ReviewView } from '../git/review/ReviewView';
import { useStore } from '@/lib/store';
import { ImageViewer } from '../editor/ImageViewer';
import { VideoViewer } from '../editor/VideoViewer';
import { HtmlViewer } from '../editor/HtmlViewer';
import { MarkdownEditor } from '../editor/MarkdownEditor';

const PDFViewer = dynamic(() => import('../editor/PDFViewer').then((m) => m.PDFViewer), {
  ssr: false,
});
const ObsidianCanvasView = dynamic(
  () => import('../obsidian-canvas/ObsidianCanvasView').then((m) => m.ObsidianCanvasView),
  { ssr: false }
);
const CanvasView = dynamic(() => import('../canvas/CanvasView').then((m) => m.CanvasView), {
  ssr: false,
});
const MindmapView = dynamic(() => import('../mindmap/MindmapView').then((m) => m.MindmapView), {
  ssr: false,
});
const ExcalidrawViewer = dynamic(
  () => import('../excalidraw/ExcalidrawViewer').then((m) => m.ExcalidrawViewer),
  { ssr: false }
);

interface EditorContentRouterProps {
  state: ReturnType<typeof useIDEState>;
  handlers: ReturnType<typeof useIDEHandlers>;
  diffTab: DiffTabState | undefined;
}

// code-gate: complexity-cyclomatic, complexity-function-length - flat router, one early return per tab type
export function EditorContentRouter({ state, handlers, diffTab }: EditorContentRouterProps) {
  if (!state.activeTabId) return null;

  if (handlers.isDiffTab && diffTab) {
    const isFileComparison = diffTab.source.kind === 'files';
    return (
      <DiffViewer
        diff={diffTab.patch}
        fileName={diffTab.filePath}
        repoPath={isFileComparison ? undefined : diffTab.repoPath}
        source={isFileComparison ? undefined : diffTab.source}
        emptyMessage={isFileComparison ? 'The files are identical' : undefined}
      />
    );
  }

  if (handlers.isReviewTab) {
    return (
      <ReviewView
        tabId={state.activeTabId}
        onApproveWorkingTree={(repoPath) => {
          // Approve on a working tree ends at the commit box of that repo.
          const store = useStore.getState();
          store.setScmView('changes');
          store.requestCommitFocus(repoPath);
          state.setActiveActivity('source-control');
        }}
      />
    );
  }

  const graphRepoPath = repoPathFromGraphTabId(state.activeTabId);
  if (graphRepoPath) return <GitGraphView key={graphRepoPath} repoPath={graphRepoPath} />;

  if (handlers.isMergeTab) {
    return (
      <MergeView
        tabId={state.activeTabId}
        onOpenSourceControl={() => state.setActiveActivity('source-control')}
      />
    );
  }

  if (state.imageData) {
    return (
      <ImageViewer src={state.imageData} fileName={state.activeTabId.split('/').pop() || ''} />
    );
  }

  if (state.videoSrc) {
    return <VideoViewer src={state.videoSrc} fileName={state.activeTabId.split('/').pop() || ''} />;
  }

  if (state.pdfData) {
    return <PDFViewer src={state.pdfData} fileName={state.activeTabId.split('/').pop() || ''} />;
  }

  if (handlers.isObsidianCanvas) {
    return (
      <ObsidianCanvasView
        nodes={state.ocNodes}
        edges={state.ocEdges}
        onNodesChange={handlers.handleOcNodesChange}
        onEdgesChange={handlers.handleOcEdgesChange}
        onTextEdit={handlers.handleOcTextEdit}
        onResize={handlers.handleOcResize}
        onFileOpen={handlers.handleOcFileOpen}
        loadFileContent={handlers.loadFileContent}
        onFileDrop={handlers.handleOcFileDrop}
        onNodeContextMenu={handlers.handleOcNodeContextMenu}
        onTicketClick={handlers.handleTicketBadgeClick}
      />
    );
  }

  if (handlers.isWorkflowFile) {
    return (
      <CanvasView
        nodes={state.canvasNodes}
        edges={state.canvasEdges}
        onNodesChange={handlers.handleCanvasNodesChange}
      />
    );
  }

  if (handlers.isMindmapTab && state.mindmapData) {
    return (
      <MindmapView
        nodes={state.mindmapData.nodes}
        edges={state.mindmapData.edges}
        onNodeEdit={handlers.handleMindmapNodeEdit}
        onNodesChange={handlers.handleMindmapNodesChange}
      />
    );
  }

  if (handlers.isExcalidrawTab) {
    return (
      <ExcalidrawViewer
        content={state.editorContent}
        filePath={state.activeTabId}
        onReload={() => void handlers.loadTabContent(state.activeTabId!)}
      />
    );
  }

  if (handlers.isHtmlTab) {
    return (
      <HtmlViewer
        content={state.editorContent}
        fileName={state.activeTabId.split('/').pop() || ''}
      />
    );
  }

  return (
    <MarkdownEditor
      content={state.editorContent}
      filePath={state.activeTabId}
      contentPath={state.editorContentPath}
      pendingJump={state.pendingJump}
      onJumpDone={state.finishJump}
      onChange={handlers.handleEditorChange}
      onSave={() => void handlers.handleSave()}
      onBlur={handlers.handleEditorBlur}
      onCursorChange={state.setCursorPos}
      onSelectionSpawn={handlers.handleSelectionSpawn}
      onWikiLinkNavigate={handlers.handleWikiLinkNavigate}
      onOpenMarkdownPath={handlers.handleFileSelect}
      onOpenLocation={handlers.openLocation}
    />
  );
}
