'use client';

import { Handle, Position, type NodeProps } from '@xyflow/react';
import { AuricIcon } from '@/app/components/ui/AuricIcon';
import {
  ATLAS_BOX_HEIGHT,
  ATLAS_BOX_WIDTH,
  ATLAS_MORE_HEIGHT,
  type AtlasBox,
  type AtlasBoxKind,
  type AtlasMore,
  type AtlasShape,
} from '@/lib/codeNavigation/atlasMap';

export interface AtlasBoxData {
  box: AtlasBox;
  shape: AtlasShape;
  /** The places of this box are listed below the map right now. */
  listed: boolean;
  /** The box was pressed: with the pointer, or without it by Enter or Space. */
  onActivate: (box: AtlasBox, byPointer: boolean) => void;
  /** The box took the focus, or with null gave it away. */
  onFocusChange: (box: AtlasBox | null) => void;
  [key: string]: unknown;
}

export interface AtlasMoreData {
  more: AtlasMore;
  shape: AtlasShape;
  onShowList: (more: AtlasMore) => void;
  [key: string]: unknown;
}

// Four kinds, four colours, all from the theme: the accent for the
// declaration, the text colour for the open file, the border grey for other
// files, the yellow for documents. An icon and the wording carry the same
// difference, so it does not hang on colour alone.
const KINDS: Record<AtlasBoxKind, { frame: string; icon: string; tint: string; note: string }> = {
  declaration: {
    frame: 'border-primary/60 bg-primary/10 hover:border-primary',
    icon: 'data_object',
    tint: 'text-primary-light',
    note: 'text-primary-light',
  },
  current: {
    frame: 'border-foreground/45 bg-white/[0.07] hover:border-foreground/70',
    icon: 'code',
    tint: 'text-foreground',
    note: 'text-foreground/80',
  },
  usage: {
    frame: 'border-white/20 bg-white/[0.03] hover:border-white/40',
    icon: 'code',
    tint: 'text-foreground-muted',
    note: 'text-foreground-muted',
  },
  document: {
    frame:
      'border-dashed border-git-modified/45 bg-git-modified/[0.05] hover:border-git-modified/70',
    icon: 'article',
    tint: 'text-git-modified',
    note: 'text-git-modified/80',
  },
};

const FRAME =
  'nodrag nopan flex h-full w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors';
const HIDDEN_HANDLE = '!pointer-events-none !opacity-0';
// The map's boxes are neither dragged nor selected, so the drawing takes them
// out of the pointer's reach. The buttons inside put themselves back in.
const CLICKABLE = 'pointer-events-auto cursor-pointer';

function BoxText({ box }: { box: AtlasBox }) {
  const kind = KINDS[box.kind];
  return (
    <>
      <AuricIcon name={kind.icon} className={`mt-0.5 shrink-0 text-sm ${kind.tint}`} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-mono text-xs leading-4 text-foreground">{box.title}</span>
        <span className="truncate text-[10px] leading-[14px] text-foreground-muted">
          {box.folder}
        </span>
        <span
          className={`mt-0.5 flex items-center gap-1.5 text-[10px] leading-[14px] ${kind.note}`}
        >
          {box.inOpenFile && (
            <span className="shrink-0 rounded-sm bg-foreground/15 px-1 font-medium text-foreground">
              This file
            </span>
          )}
          <span className="truncate">{box.note}</span>
        </span>
      </span>
    </>
  );
}

/**
 * Where a line leaves or enters a box. Beside each other, the files point
 * right at the declaration. Below it, they point left, and their lines meet
 * under the declaration's left corner.
 */
function LineEnd({ shape, of }: { shape: AtlasShape; of: 'file' | 'declaration' }) {
  const below = shape === 'below';
  const side = { file: below ? Position.Left : Position.Right, declaration: Position.Left };
  return of === 'declaration' && below ? (
    <Handle
      type="target"
      position={Position.Bottom}
      isConnectable={false}
      className={HIDDEN_HANDLE}
      style={{ left: 14 }}
    />
  ) : (
    <Handle
      type={of === 'declaration' ? 'target' : 'source'}
      position={side[of]}
      isConnectable={false}
      className={HIDDEN_HANDLE}
    />
  );
}

/** One file of the map. A click opens it at its first place. */
export function AtlasBoxNode({ data }: NodeProps & { data: AtlasBoxData }) {
  const { box, shape, listed, onActivate, onFocusChange } = data;
  const [first] = box.locations;
  const frame = `${FRAME} ${KINDS[box.kind].frame}`;
  return (
    <div
      data-testid="atlas-box"
      data-kind={box.kind}
      data-box-id={box.id}
      style={{ width: ATLAS_BOX_WIDTH, height: ATLAS_BOX_HEIGHT }}
    >
      <LineEnd shape={shape} of={box.kind === 'declaration' ? 'declaration' : 'file'} />
      {first ? (
        <button
          type="button"
          aria-label={box.summary}
          aria-expanded={box.locations.length > 1 ? listed : undefined}
          title={first.path}
          // A click that Enter or Space made counts no press of the pointer.
          onClick={(event) => onActivate(box, event.detail > 0)}
          onFocus={() => onFocusChange(box)}
          onBlur={() => onFocusChange(null)}
          className={`${frame} ${CLICKABLE}`}
        >
          <BoxText box={box} />
        </button>
      ) : (
        <div className={`${frame} border-dashed`}>
          <BoxText box={box} />
        </div>
      )}
    </div>
  );
}

/** Stands for the files the map does not draw. A click lists all of them. */
export function AtlasMoreNode({ data }: NodeProps & { data: AtlasMoreData }) {
  const { more, shape, onShowList } = data;
  return (
    <div data-testid="atlas-more" style={{ width: ATLAS_BOX_WIDTH, height: ATLAS_MORE_HEIGHT }}>
      <LineEnd shape={shape} of="file" />
      <button
        type="button"
        title="Show the full list"
        onClick={() => onShowList(more)}
        className={`${CLICKABLE} nodrag nopan flex h-full w-full items-center gap-2 rounded-lg border border-dashed border-white/25 px-2.5 text-left text-[11px] text-foreground-muted transition-colors hover:border-white/40 hover:text-foreground`}
      >
        <AuricIcon name="more_horiz" className="shrink-0 text-sm" />
        <span className="truncate">{more.label}</span>
      </button>
    </div>
  );
}
