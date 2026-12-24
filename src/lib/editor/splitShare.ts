/** The side takes half of the split until the user drags the divider. */
export const DEFAULT_SPLIT_SHARE = 0.5;
/** Narrower than this, a preview or a map is hard to read. A drag stops here. */
export const MIN_SIDE_WIDTH = 280;
/** What the editor keeps, whatever the side would take. */
export const MIN_EDITOR_WIDTH = 240;
/** Narrower than this, the side has no room for its own header. It is left out instead. */
export const SMALLEST_SIDE_WIDTH = 200;
/** Before the split is measured (and where nothing is laid out, as in tests). */
const UNMEASURED_SIDE_WIDTH = 480;

/** The remembered share of the split that the side takes, between 0 and 1. */
export function parseStoredSplitShare(raw: string | null): number {
  const share = raw === null || raw === '' ? Number.NaN : Number(raw);
  return share > 0 && share < 1 ? share : DEFAULT_SPLIT_SHARE;
}

/**
 * The widths the side can have in a split of `total` pixels. The editor keeps
 * its minimum first: where that leaves the side less than its own minimum, the
 * side has what is left, and where that is too little to show anything, the
 * answer is null and the editor has the whole split.
 */
export function sideWidthLimits(total: number): { min: number; max: number } | null {
  if (total <= 0) return { min: MIN_SIDE_WIDTH, max: MIN_SIDE_WIDTH };
  const room = total - MIN_EDITOR_WIDTH;
  if (room < SMALLEST_SIDE_WIDTH) return null;
  return { min: Math.min(MIN_SIDE_WIDTH, room), max: room };
}

/**
 * The side's width in pixels for its share of a split of `total` pixels, or
 * null where the split has no room for a side.
 */
export function sideWidthOf(share: number, total: number): number | null {
  if (total <= 0) return UNMEASURED_SIDE_WIDTH;
  const limits = sideWidthLimits(total);
  return limits && Math.min(limits.max, Math.max(limits.min, Math.round(share * total)));
}

/** The share a width stands for, or null while the split is not measured. */
export function shareOfSplit(width: number, total: number): number | null {
  // Four digits place the divider to the pixel and keep the stored value short.
  return total > 0 ? Math.round((width / total) * 10_000) / 10_000 : null;
}
