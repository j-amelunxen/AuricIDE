'use client';

import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  type OnNodesChange,
} from '@xyflow/react';
import { applyNodePositionChanges } from '@/lib/canvas/nodeChanges';
import '@xyflow/react/dist/style.css';
import { ProcessNode } from './ProcessNode';
import type { WorkflowEdge, WorkflowNode } from '@/lib/canvas/markdownParser';
import { useCallback, useMemo } from 'react';

const nodeTypes = { process: ProcessNode };

interface CanvasViewProps {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  onNodesChange?: (nodes: WorkflowNode[]) => void;
  onNodeSelect?: (id: string | null) => void;
}

export function CanvasView({ nodes, edges, onNodesChange, onNodeSelect }: CanvasViewProps) {
  const rfNodes = useMemo(
    () =>
      nodes.map((node) => ({
        id: node.id,
        type: 'process',
        position: node.position,
        data: {
          title: node.title,
          description: node.description,
          nodeType: node.type,
          tags: node.tags,
        },
      })),
    [nodes]
  );

  const rfEdges = useMemo(
    () =>
      edges.map((edge, index) => ({
        id: `e-${edge.source}-${edge.target}-${index}`,
        source: edge.source,
        target: edge.target,
        animated: true,
        style: { stroke: 'var(--primary)' }, // Auric purple for edges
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
        onNodeClick={(_event, node) => onNodeSelect?.(node.id)}
        onPaneClick={() => onNodeSelect?.(null)}
        fitView
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#1e2d3d" />
        <Controls />
      </ReactFlow>
    </div>
  );
}
