'use client';

import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  type OnNodesChange,
} from '@xyflow/react';
import { applyNodePositionChanges } from '@/lib/canvas/nodeChanges';
import '@xyflow/react/dist/style.css';
import { MindmapNode } from './MindmapNode';
import type { MindmapEdge, MindmapNode as MindmapNodeType } from '@/lib/mindmap/mindmapParser';
import { useCallback, useMemo } from 'react';

const nodeTypes = { mindmap: MindmapNode };

interface MindmapViewProps {
  nodes: MindmapNodeType[];
  edges: MindmapEdge[];
  onNodeEdit: (id: string, newContent: string) => void;
  onNodesChange?: (nodes: MindmapNodeType[]) => void;
}

export function MindmapView({ nodes, edges, onNodeEdit, onNodesChange }: MindmapViewProps) {
  const rfNodes = useMemo(
    () =>
      nodes.map((node) => ({
        id: node.id,
        type: 'mindmap' as const,
        position: node.position,
        data: {
          content: node.content,
          level: node.level,
          onEdit: onNodeEdit,
        },
      })),
    [nodes, onNodeEdit]
  );

  const rfEdges = useMemo(
    () =>
      edges.map((edge, index) => ({
        id: `e-${edge.source}-${edge.target}-${index}`,
        source: edge.source,
        target: edge.target,
        animated: true,
        style: { stroke: 'var(--primary)' },
      })),
    [edges]
  );

  const handleNodesChange: OnNodesChange = useCallback(
    (changes) => {
      if (!onNodesChange) return;
      const updatedNodes = applyNodePositionChanges(changes, rfNodes, nodes);
      if (updatedNodes) {
        onNodesChange(updatedNodes);
      }
    },
    [nodes, rfNodes, onNodesChange]
  );

  return (
    <div className="h-full w-full" style={{ backgroundColor: '#0c1219' }}>
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        onNodesChange={handleNodesChange}
        fitView
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#1e2d3d" />
        <Controls />
        <MiniMap />
      </ReactFlow>
    </div>
  );
}
