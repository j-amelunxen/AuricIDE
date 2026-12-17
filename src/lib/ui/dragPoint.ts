export interface DragPoint {
  x: number;
  y: number;
}

/**
 * What a native file-drag position is measured in.
 * macOS reports AppKit points. Windows reports physical pixels.
 */
export type DragPointSpace = 'logical' | 'physical';

/**
 * CSS pixel under a native file-drag position, for `getBoundingClientRect`
 * and `elementFromPoint`.
 *
 * wry on macOS copies `NSDraggingInfo.draggingLocation`, which is already in
 * points — the same space as the DOM. Dividing that by `devicePixelRatio`
 * shifts the hit up and to the left, so the drop has to land to the right of
 * the target before it counts as inside. Windows `ScreenToClient` on a
 * DPI-aware process is physical pixels, and those do need the division.
 */
export function dragPointToClient(
  position: DragPoint,
  scale: number,
  space: DragPointSpace
): DragPoint {
  if (space === 'logical' || !(scale > 0) || scale === 1) {
    return { x: position.x, y: position.y };
  }
  return { x: position.x / scale, y: position.y / scale };
}

/** The space this machine's webview drag events use. */
export function nativeDragPointSpace(): DragPointSpace {
  if (typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || '')) {
    return 'logical';
  }
  return 'physical';
}
