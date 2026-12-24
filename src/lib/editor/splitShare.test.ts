import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPLIT_SHARE,
  MIN_EDITOR_WIDTH,
  MIN_SIDE_WIDTH,
  SMALLEST_SIDE_WIDTH,
  parseStoredSplitShare,
  shareOfSplit,
  sideWidthLimits,
  sideWidthOf,
} from './splitShare';

describe('parseStoredSplitShare', () => {
  it('starts at half', () => {
    expect(DEFAULT_SPLIT_SHARE).toBe(0.5);
    expect(parseStoredSplitShare(null)).toBe(0.5);
  });

  it('reads a stored share', () => {
    expect(parseStoredSplitShare('0.35')).toBe(0.35);
  });

  it.each(['', 'wide', 'NaN', '0', '1', '-0.2', '1.4'])('falls back to half for %j', (raw) => {
    expect(parseStoredSplitShare(raw)).toBe(0.5);
  });
});

describe('sideWidthOf', () => {
  it('is the share of the room there is', () => {
    expect(sideWidthOf(0.5, 1000)).toBe(500);
    expect(sideWidthOf(0.4, 1200)).toBe(480);
  });

  it('leaves the side wide enough to read', () => {
    expect(sideWidthOf(0.1, 1000)).toBe(MIN_SIDE_WIDTH);
  });

  it('leaves the editor wide enough to type in', () => {
    expect(sideWidthOf(0.9, 1000)).toBe(1000 - MIN_EDITOR_WIDTH);
  });

  it('gives the side what the editor leaves where both do not fit at their minimum', () => {
    const total = MIN_EDITOR_WIDTH + MIN_SIDE_WIDTH - 40;
    expect(sideWidthOf(0.5, total)).toBe(MIN_SIDE_WIDTH - 40);
    expect(sideWidthOf(0.9, total)).toBe(MIN_SIDE_WIDTH - 40);
  });

  it('has no width for the side where the editor needs the room', () => {
    expect(sideWidthOf(0.5, MIN_EDITOR_WIDTH + SMALLEST_SIDE_WIDTH - 1)).toBeNull();
    expect(sideWidthOf(0.5, 214)).toBeNull();
  });

  it('answers a fixed width while the room is not measured yet', () => {
    expect(sideWidthOf(0.5, 0)).toBe(480);
  });
});

describe('sideWidthLimits', () => {
  it('is the range a drag can reach', () => {
    expect(sideWidthLimits(1000)).toEqual({ min: MIN_SIDE_WIDTH, max: 1000 - MIN_EDITOR_WIDTH });
  });

  it('never takes from what the editor keeps', () => {
    for (const total of [214, 300, 440, 519, 520, 800]) {
      const limits = sideWidthLimits(total);
      if (limits) expect(total - limits.max).toBeGreaterThanOrEqual(MIN_EDITOR_WIDTH);
    }
  });

  it('is one width, below the usual minimum, where the editor leaves less than that', () => {
    const room = MIN_SIDE_WIDTH - 30;
    expect(sideWidthLimits(MIN_EDITOR_WIDTH + room)).toEqual({ min: room, max: room });
  });

  it('is nothing where the side would be too narrow to show anything', () => {
    expect(sideWidthLimits(MIN_EDITOR_WIDTH + SMALLEST_SIDE_WIDTH)).not.toBeNull();
    expect(sideWidthLimits(MIN_EDITOR_WIDTH + SMALLEST_SIDE_WIDTH - 1)).toBeNull();
  });

  it('is the usual minimum while the room is not measured yet', () => {
    expect(sideWidthLimits(0)).toEqual({ min: MIN_SIDE_WIDTH, max: MIN_SIDE_WIDTH });
  });
});

describe('shareOfSplit', () => {
  it('turns a dragged width back into a share', () => {
    expect(shareOfSplit(400, 1000)).toBe(0.4);
    expect(shareOfSplit(413, 1237)).toBe(0.3339);
  });

  it('knows no share while the room is not measured', () => {
    expect(shareOfSplit(400, 0)).toBeNull();
  });
});
