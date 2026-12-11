'use client';

import { isVirtualTabId } from '@/lib/git/virtualTabId';
import { isMindmapTabId } from '@/lib/ide/mindmapTabId';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  ConnectionMode,
  Controls,
  MiniMap,
  type NodeTypes,
  type NodeMouseHandler,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useStore } from '@/lib/store';
import { layoutLinkGraph } from '@/lib/graph/linkGraphLayout';
import { isMarkdownPath } from '@/lib/markdown/markdownPath';
import { LinkGraphNode } from './LinkGraphNode';
import { LinkGraphPreview, type LinkGraphPreviewTarget } from './LinkGraphPreview';
import { useLinkGraphContentMatches } from './useLinkGraphContentMatches';
import { accentColor } from '@/lib/theme/accent';
import { AuricIcon } from '@/app/components/ui/AuricIcon';

const nodeTypes: NodeTypes = {
  // XYFlow requires NodeTypes to accept generic node props
  linkGraph: LinkGraphNode as NodeTypes[string],
};

const PREVIEW_WIDTH = 350;
const PREVIEW_HEIGHT = 340;
const PREVIEW_GAP = 10;

interface PositionedPreview extends LinkGraphPreviewTarget {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
}

export interface LinkGraphViewProps {
  onFileSelect?: (path: string) => void;
  hideFullscreen?: boolean;
}

export function LinkGraphView({ onFileSelect, hideFullscreen }: LinkGraphViewProps) {
  const linkIndex = useStore((s) => s.linkIndex);
  const brokenLinks = useStore((s) => s.brokenLinks);
  const allFilePaths = useStore((s) => s.allFilePaths);
  const [searchQuery, setSearchQuery] = useState('');
  const [includeContents, setIncludeContents] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [preview, setPreview] = useState<PositionedPreview | null>(null);
  const graphRef = useRef<HTMLDivElement>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeFilePath = useStore((s) => {
    const activeTab = s.activeTabId;
    if (activeTab && !isVirtualTabId(activeTab) && !isMindmapTabId(activeTab)) {
      return activeTab;
    }
    return null;
  });

  const { nodes, edges } = useMemo(
    () => layoutLinkGraph({ linkIndex, brokenLinks, allFilePaths, activeFilePath }),
    [linkIndex, brokenLinks, allFilePaths, activeFilePath]
  );
  const initialFit = useMemo(() => {
    const connected = new Set(edges.flatMap(({ source, target }) => [source, target]));
    return {
      padding: 0.24,
      maxZoom: 0.9,
      nodes: connected.size ? [...connected].map((id) => ({ id })) : undefined,
    };
  }, [edges]);

  const query = searchQuery.trim().toLowerCase();
  const contentMatches = useLinkGraphContentMatches(nodes, includeContents ? query : '');
  const matches = useMemo(
    () =>
      new Set(
        nodes
          .filter(
            ({ id, data }) =>
              data.label.toLowerCase().includes(query) || contentMatches?.ids.has(id)
          )
          .map(({ id }) => id)
      ),
    [nodes, query, contentMatches]
  );
  const searching = Boolean(query && includeContents && nodes.length > 0 && !contentMatches);

  const visibleNodes = useMemo(
    () =>
      query
        ? nodes.map((node) => ({ ...node, style: { opacity: matches.has(node.id) ? 1 : 0.32 } }))
        : nodes,
    [nodes, query, matches]
  );

  const visibleEdges = useMemo(
    () =>
      edges.map((edge) => ({
        ...edge,
        style: {
          opacity: !query || matches.has(edge.source) || matches.has(edge.target) ? 1 : 0.18,
        },
      })),
    [edges, query, matches]
  );

  const cancelPreviewTimer = useCallback(() => {
    if (previewTimer.current !== null) clearTimeout(previewTimer.current);
    previewTimer.current = null;
  }, []);

  useEffect(() => cancelPreviewTimer, [cancelPreviewTimer]);

  const closePreview = useCallback(() => {
    cancelPreviewTimer();
    setPreview(null);
  }, [cancelPreviewTimer]);

  const schedulePreview = useCallback(
    (target: LinkGraphPreviewTarget, element: Element) => {
      cancelPreviewTimer();
      const bounds = graphRef.current?.getBoundingClientRect();
      if (!bounds) return;
      const anchor = element.getBoundingClientRect();
      const margin = 12;
      const toolbarClearance = 58;
      const width = Math.min(PREVIEW_WIDTH, bounds.width - 2 * margin);
      const maxHeight = Math.min(PREVIEW_HEIGHT, bounds.height - toolbarClearance - margin);
      const right = anchor.right - bounds.left + PREVIEW_GAP;
      const left =
        right + width + margin <= bounds.width
          ? right
          : Math.max(margin, anchor.left - bounds.left - PREVIEW_GAP - width);
      const top = Math.max(
        toolbarClearance,
        Math.min(anchor.top - bounds.top, bounds.height - maxHeight - margin)
      );
      previewTimer.current = setTimeout(
        () => setPreview({ ...target, left, top, width, maxHeight }),
        220
      );
    },
    [cancelPreviewTimer]
  );

  const dismissPreviewSoon = useCallback(() => {
    cancelPreviewTimer();
    previewTimer.current = setTimeout(() => setPreview(null), 300);
  }, [cancelPreviewTimer]);

  const handleNodeMouseEnter: NodeMouseHandler = useCallback(
    (event, node) => {
      const { fullPath, label } = node.data;
      if (typeof fullPath === 'string' && isMarkdownPath(fullPath) && typeof label === 'string') {
        schedulePreview({ path: fullPath, label }, event.currentTarget);
      } else {
        closePreview();
      }
    },
    [schedulePreview, closePreview]
  );

  const handleNodeClick: NodeMouseHandler = useCallback(
    (_event, node) => {
      closePreview();
      const fullPath = node.data?.fullPath;
      if (fullPath && onFileSelect) {
        onFileSelect(fullPath as string);
      }
    },
    [closePreview, onFileSelect]
  );

  const content = (
    <div
      ref={graphRef}
      data-testid="link-graph-view"
      className={isFullscreen ? 'flowchart-fullscreen-overlay' : 'relative h-full w-full'}
      onFocusCapture={(event) => {
        const element = event.target.closest<HTMLElement>('.react-flow__node');
        const note = element && nodes.find(({ id }) => id === element.dataset.id);
        if (element && note?.data.fullPath && isMarkdownPath(note.data.fullPath)) {
          schedulePreview({ path: note.data.fullPath, label: note.data.label }, element);
        }
      }}
      onBlurCapture={(event) => {
        if (event.target.closest('.react-flow__node')) dismissPreviewSoon();
      }}
    >
      <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-wrap items-start justify-between gap-2">
        <div className="pointer-events-auto flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-white/10 bg-surface px-2.5 py-1.5">
          <label className="relative min-w-0 max-w-full">
            <AuricIcon
              name="search"
              aria-hidden="true"
              className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-foreground-muted"
            />
            <input
              data-testid="link-graph-search"
              type="search"
              aria-label="Filter notes"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter notes…"
              className="h-7 w-40 max-w-full rounded-md bg-background pl-7 pr-2 text-xs text-foreground placeholder:text-foreground-muted"
            />
          </label>
          <label className="flex items-center gap-1.5 text-xs text-foreground">
            <input
              type="checkbox"
              checked={includeContents}
              onChange={(event) => setIncludeContents(event.target.checked)}
              className="accent-primary"
            />
            Include note contents
          </label>
          {!hideFullscreen && (
            <button
              type="button"
              data-testid="link-graph-fullscreen"
              onClick={() => {
                closePreview();
                setIsFullscreen(!isFullscreen);
              }}
              className="flowchart-expand-btn"
            >
              <AuricIcon
                name={isFullscreen ? 'close_fullscreen' : 'open_in_full'}
                className="text-sm"
              />
              {isFullscreen ? 'Exit' : 'Expand'}
            </button>
          )}
        </div>
        <div className="rounded-lg border border-white/10 bg-surface px-2.5 py-1.5 text-xs text-foreground-muted">
          <div className="flex items-center gap-2" role="status">
            <span>
              {query ? `${matches.size} of ${nodes.length} nodes match` : `${nodes.length} nodes`}
            </span>
            <span aria-hidden="true">·</span>
            <span>{edges.length} edges</span>
          </div>
          {searching && <p className="mt-1">Searching note contents…</p>}
          {contentMatches?.unreadable && <p className="mt-1">Some notes could not be searched.</p>}
        </div>
      </div>

      {nodes.length === 0 ? (
        <div className="flex h-full items-center justify-center text-foreground-muted text-sm">
          <div className="text-center">
            <AuricIcon name="hub" className="text-3xl text-foreground-muted/40 mb-2 block" />
            <p>No wiki-links found</p>
            <p className="text-xs mt-1 opacity-60">Create [[links]] in your markdown files</p>
          </div>
        </div>
      ) : (
        <ReactFlow
          nodes={visibleNodes}
          edges={visibleEdges}
          nodeTypes={nodeTypes}
          onNodeClick={handleNodeClick}
          onNodeMouseEnter={handleNodeMouseEnter}
          onNodeMouseLeave={dismissPreviewSoon}
          onMoveStart={closePreview}
          connectionMode={ConnectionMode.Loose}
          nodesConnectable={false}
          fitView
          fitViewOptions={initialFit}
          proOptions={{ hideAttribution: false }}
          minZoom={0.05}
          maxZoom={2}
        >
          <Background color="#1a1a2e" gap={20} size={1} />
          <Controls />
          <MiniMap
            pannable
            zoomable
            nodeColor={(node) => {
              if (node.data?.isBroken) return '#ff4a4a';
              if (node.data?.isActive) return accentColor();
              return '#2a3b4d';
            }}
            maskColor="rgba(0, 0, 0, 0.7)"
          />
        </ReactFlow>
      )}
      {preview && (
        <div
          className="absolute z-20 flex flex-col"
          style={{
            left: preview.left,
            top: preview.top,
            width: Math.max(0, preview.width),
            maxHeight: Math.max(0, preview.maxHeight),
          }}
        >
          <LinkGraphPreview
            key={preview.path}
            target={preview}
            onKeepOpen={cancelPreviewTimer}
            onLeave={dismissPreviewSoon}
          />
        </div>
      )}
    </div>
  );

  return content;
}
