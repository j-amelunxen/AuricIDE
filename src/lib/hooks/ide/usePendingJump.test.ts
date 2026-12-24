// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { usePendingJump } from './usePendingJump';

const inB = (line: number) => ({ path: '/p/b.ts', line, column: 7, length: 5 });

function setup(activeTabId: string | null = '/p/b.ts') {
  return renderHook(({ active }) => usePendingJump(active), {
    initialProps: { active: activeTabId },
  });
}

describe('the jump that waits for the editor', () => {
  it('holds a jump until the editor has made it, and then lets go of it', () => {
    const { result } = setup();
    expect(result.current.pendingJump).toBeUndefined();

    act(() => result.current.jumpTo(inB(30)));
    const jump = result.current.pendingJump!;
    expect(jump).toEqual(inB(30));

    act(() => result.current.finishJump(jump));
    expect(result.current.pendingJump).toBeUndefined();
  });

  it('lets the newest jump win', () => {
    const { result } = setup();

    act(() => result.current.jumpTo(inB(30)));
    const first = result.current.pendingJump!;
    act(() => result.current.jumpTo(inB(50)));
    expect(result.current.pendingJump).toEqual(inB(50));

    // The older jump being reported as made does not take the newer one away.
    act(() => result.current.finishJump(first));
    expect(result.current.pendingJump).toEqual(inB(50));
  });

  it('makes the same place two jumps', () => {
    const { result } = setup();
    const place = inB(30);

    act(() => result.current.jumpTo(place));
    const first = result.current.pendingJump!;
    act(() => result.current.finishJump(first));
    act(() => result.current.jumpTo(place));

    expect(result.current.pendingJump).toEqual(place);
    expect(result.current.pendingJump).not.toBe(first);
  });

  it('is over once another tab is shown, also when the user comes back', () => {
    const { result, rerender } = setup();
    act(() => result.current.jumpTo(inB(30)));

    rerender({ active: '/p/c.ts' });
    expect(result.current.pendingJump).toBeUndefined();

    rerender({ active: '/p/b.ts' });
    expect(result.current.pendingJump).toBeUndefined();
  });

  it('takes no jump for a file that is not the one shown', () => {
    const { result, rerender } = setup('/p/a.ts');

    act(() => result.current.jumpTo(inB(30)));
    expect(result.current.pendingJump).toBeUndefined();

    rerender({ active: '/p/b.ts' });
    expect(result.current.pendingJump).toBeUndefined();
  });
});
