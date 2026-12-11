'use client';

import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  LINK_GRAPH_NODE_HEIGHT,
  LINK_GRAPH_NODE_WIDTH,
  type LinkGraphNodeData,
} from '@/lib/graph/linkGraphLayout';
import { AuricIcon } from '@/app/components/ui/AuricIcon';

type LinkGraphNodeProps = NodeProps & { data: LinkGraphNodeData };

function LinkGraphNodeBase({ data }: LinkGraphNodeProps) {
  const { label, fullPath, isActive, isBroken, linkCount, backlinkCount } = data;

  let borderClass = 'border-[#2a3b4d]';
  let extraClass = '';

  if (isBroken) {
    borderClass = 'border-[#ff4a4a] border-dashed';
    extraClass = 'opacity-70';
  } else if (isActive) {
    borderClass = 'border-primary';
    extraClass = 'neon-glow';
  }

  return (
    <div
      data-testid="link-graph-node"
      title={fullPath ?? label}
      className={`flex cursor-pointer flex-col justify-center rounded-lg border bg-[#16202c] px-3 py-2 font-mono text-xs text-[#e2e8f0] transition duration-150 hover:border-primary/40 hover:shadow-[0_0_8px_rgba(var(--primary-rgb),0.2)] ${borderClass} ${extraClass}`}
      style={{ width: LINK_GRAPH_NODE_WIDTH, height: LINK_GRAPH_NODE_HEIGHT }}
    >
      <div className="flex items-center gap-2">
        <AuricIcon
          name={isBroken ? 'broken_image' : 'description'}
          className="text-sm text-primary-light"
        />
        <span className="min-w-0 truncate font-medium">{label}</span>
      </div>

      {(linkCount > 0 || backlinkCount > 0) && (
        <div className="flex items-center gap-2 mt-1 text-[10px] text-foreground-muted">
          {linkCount > 0 && (
            <span className="flex items-center gap-0.5">
              <AuricIcon name="arrow_forward" className="text-[10px]" />
              {linkCount}
            </span>
          )}
          {backlinkCount > 0 && (
            <span className="flex items-center gap-0.5">
              <AuricIcon name="arrow_back" className="text-[10px]" />
              {backlinkCount}
            </span>
          )}
        </div>
      )}

      {Object.values(Position).map((position) => (
        <Handle
          key={position}
          id={position}
          type="source"
          position={position}
          className="!opacity-0"
        />
      ))}
    </div>
  );
}

export const LinkGraphNode = memo(LinkGraphNodeBase);
