'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface ResizablePanelProps {
  direction: 'horizontal' | 'vertical';
  defaultSize: number;
  minSize: number;
  maxSize?: number;
  /**
   * The size, when the owner keeps it (to remember it, or to derive it from
   * the room around the panel). Without it the panel keeps its own.
   */
  size?: number;
  /** The handle moved the size, by pointer or by key. */
  onResize?: (size: number) => void;
  /** A drag ended, or a key moved the size: the moment to remember it. */
  onResizeEnd?: (size: number) => void;
  /**
   * Names the handle and makes it a control of its own: a separator the
   * keyboard can reach and move, 24 px wide for the pointer, with a line that
   * shows at rest. Without a label the handle is a thin strip for the pointer only.
   */
  handleLabel?: string;
  collapsed?: boolean;
  children: React.ReactNode;
  className?: string;
  handlePosition?: 'start' | 'end';
}

const KEY_STEP = 16;

// A labelled handle keeps its 4 px in the layout. The room the pointer can
// press (`before`) and the line at rest (`after`) are laid over the panel's
// own edge: the neighbour's edge, where its scrollbar is, stays its own.
const CONTROL =
  "relative before:absolute before:z-10 before:content-[''] after:absolute after:bg-foreground/45 after:transition-opacity after:content-[''] hover:after:opacity-0 focus-visible:bg-primary focus-visible:outline-none focus-visible:after:opacity-0";
const CONTROL_AT = {
  horizontal: {
    start: 'before:inset-y-0 before:left-0 before:w-6 after:inset-y-0 after:left-0 after:w-px',
    end: 'before:inset-y-0 before:right-0 before:w-6 after:inset-y-0 after:right-0 after:w-px',
  },
  vertical: {
    start: 'before:inset-x-0 before:top-0 before:h-6 after:inset-x-0 after:top-0 after:h-px',
    end: 'before:inset-x-0 before:bottom-0 before:h-6 after:inset-x-0 after:bottom-0 after:h-px',
  },
};

// code-gate: complexity-parameter-count - one destructured props object, not positional parameters
export function ResizablePanel({
  direction,
  defaultSize,
  minSize,
  maxSize,
  size: givenSize,
  onResize,
  onResizeEnd,
  handleLabel,
  collapsed = false,
  children,
  className = '',
  handlePosition = 'end',
}: ResizablePanelProps) {
  const [ownSize, setOwnSize] = useState(defaultSize);
  const size = givenSize ?? ownSize;
  const panelRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragging.current = false;
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  const isHorizontal = direction === 'horizontal';
  const currentSize = collapsed ? 0 : size;
  // A handle at the start grows the panel when it moves towards the start.
  const flip = handlePosition === 'start' ? -1 : 1;

  const resizeTo = useCallback(
    (wanted: number) => {
      const next = Math.max(minSize, maxSize ? Math.min(maxSize, wanted) : wanted);
      setOwnSize(next);
      onResize?.(next);
      return next;
    },
    [minSize, maxSize, onResize]
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      cleanupDragRef.current?.();
      dragging.current = true;

      const startPos = isHorizontal ? e.clientX : e.clientY;
      const startSize = size;
      let reached: number | null = null;

      const handleMouseMove = (moveEvent: MouseEvent) => {
        if (!dragging.current) return;
        const currentPos = isHorizontal ? moveEvent.clientX : moveEvent.clientY;
        reached = resizeTo(startSize + (currentPos - startPos) * flip);
      };

      const stopDrag = () => {
        dragging.current = false;
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', stopDrag);
        if (cleanupDragRef.current === stopDrag) cleanupDragRef.current = null;
      };
      const endDrag = () => {
        stopDrag();
        if (reached !== null) onResizeEnd?.(reached);
      };

      // Unmounting mid-drag stops listening and reports nothing.
      cleanupDragRef.current = () => {
        stopDrag();
        document.removeEventListener('mouseup', endDrag);
      };
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', endDrag);
    },
    [isHorizontal, size, flip, resizeTo, onResizeEnd]
  );

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const [towardsStart, towardsEnd] = isHorizontal
      ? ['ArrowLeft', 'ArrowRight']
      : ['ArrowUp', 'ArrowDown'];
    const targets: Record<string, number | undefined> = {
      [towardsStart]: size - KEY_STEP * flip,
      [towardsEnd]: size + KEY_STEP * flip,
      Home: minSize,
      End: maxSize,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    onResizeEnd?.(resizeTo(target));
  };

  const sizeStyle = isHorizontal ? { width: `${currentSize}px` } : { height: `${currentSize}px` };

  const handleClasses = isHorizontal
    ? 'w-1 cursor-col-resize hover:bg-primary/50'
    : 'h-1 cursor-row-resize hover:bg-primary/50';

  const handle = !collapsed && (
    <div
      data-testid="resize-handle"
      className={`flex-shrink-0 transition-colors ${handleClasses} ${
        handleLabel ? `${CONTROL} ${CONTROL_AT[direction][handlePosition]}` : ''
      }`}
      onMouseDown={handleMouseDown}
      {...(handleLabel
        ? {
            role: 'separator',
            tabIndex: 0,
            'aria-label': handleLabel,
            'aria-orientation': isHorizontal ? 'vertical' : 'horizontal',
            'aria-valuenow': Math.round(size),
            'aria-valuemin': minSize,
            'aria-valuemax': maxSize,
            'aria-valuetext': `${Math.round(size)} pixels`,
            onKeyDown: handleKeyDown,
          }
        : {})}
    />
  );

  return (
    <div
      ref={panelRef}
      data-testid="resizable-panel"
      className={`relative flex overflow-hidden ${isHorizontal ? 'flex-row' : 'flex-col'} ${className}`}
      style={sizeStyle}
    >
      {handlePosition === 'start' && handle}
      <div className="flex-1 min-h-0 min-w-0">{children}</div>
      {handlePosition === 'end' && handle}
    </div>
  );
}
