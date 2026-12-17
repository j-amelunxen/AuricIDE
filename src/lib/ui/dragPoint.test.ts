import { describe, expect, it } from 'vitest';
import { dragPointToClient } from './dragPoint';

describe('dragPointToClient', () => {
  it('keeps AppKit points on macOS, even on a retina display', () => {
    // A cursor just to the right of a dialog must stay outside. Dividing by 2
    // would pull that point into the dialog, which is the offset on screen.
    expect(dragPointToClient({ x: 500, y: 200 }, 2, 'logical')).toEqual({ x: 500, y: 200 });
  });

  it('turns Windows physical pixels into CSS pixels', () => {
    expect(dragPointToClient({ x: 100, y: 400 }, 2, 'physical')).toEqual({ x: 50, y: 200 });
  });

  it('leaves a 1x display alone', () => {
    expect(dragPointToClient({ x: 50, y: 200 }, 1, 'physical')).toEqual({ x: 50, y: 200 });
  });
});
