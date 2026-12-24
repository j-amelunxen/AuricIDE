// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixtures from '@/lib/codeNavigation/contract.fixtures.json';
import type { CodeIndexStatus } from '@/lib/codeNavigation/types';

const backend = vi.hoisted(() => ({
  open: vi.fn(async (_projectRoot: string) => {}),
  status: vi.fn(async (_projectRoot: string): Promise<unknown> => null),
  emit: null as ((status: unknown) => void) | null,
  unsubscribe: vi.fn(),
}));
vi.mock('@/lib/tauri/codeNavigation', () => ({
  codeIndexOpen: backend.open,
  codeIndexStatus: backend.status,
  onCodeIndexStatus: (heard: (status: unknown) => void) => {
    backend.emit = heard;
    return backend.unsubscribe;
  },
}));

import { useStore } from '@/lib/store';
import { useCodeIndex } from './useCodeIndex';

const [idle, scanning, ready] = fixtures.code_index_status as CodeIndexStatus[];
const root = scanning.projectRoot;
const shown = () => useStore.getState().codeIndexStatus;
/** Lets the open call and the status question after it come back. */
const answered = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.clearAllMocks();
  backend.status.mockResolvedValue(null);
  backend.emit = null;
});

afterEach(() => {
  useStore.setState({ codeIndexStatus: null });
});

describe('useCodeIndex', () => {
  it('starts the scan once for the project that is open', async () => {
    const { rerender } = renderHook(({ path }) => useCodeIndex(path), {
      initialProps: { path: root as string | null },
    });
    rerender({ path: root });
    await answered();

    expect(backend.open).toHaveBeenCalledExactlyOnceWith(root);
  });

  it('asks for nothing without a project', async () => {
    renderHook(() => useCodeIndex(null));
    await answered();

    expect(backend.open).not.toHaveBeenCalled();
    expect(backend.status).not.toHaveBeenCalled();
    expect(backend.emit).toBeNull();
  });

  it('starts the scan of the next project on a switch', async () => {
    const { rerender } = renderHook(({ path }) => useCodeIndex(path), {
      initialProps: { path: root },
    });
    rerender({ path: '/other' });
    await answered();

    expect(backend.open.mock.calls).toEqual([[root], ['/other']]);
    expect(backend.unsubscribe).toHaveBeenCalledOnce();
  });

  it('keeps the progress the backend reports for the open project', () => {
    renderHook(() => useCodeIndex(root));

    backend.emit?.(scanning);
    expect(shown()).toEqual(scanning);
    backend.emit?.(ready);
    expect(shown()).toEqual(ready);
  });

  it('leaves out the progress of another project', () => {
    renderHook(() => useCodeIndex('/other'));
    backend.emit?.(scanning);
    expect(shown()).toBeNull();
  });

  it('asks once how far the scan is, for a scan that reported before anyone listened', async () => {
    backend.status.mockResolvedValue(scanning);
    renderHook(() => useCodeIndex(root));
    await answered();

    expect(backend.status).toHaveBeenCalledExactlyOnceWith(root);
    expect(shown()).toEqual(scanning);
  });

  it('does not put that answer over a report that came in meanwhile', async () => {
    backend.status.mockResolvedValue(scanning);
    renderHook(() => useCodeIndex(root));
    backend.emit?.(ready);
    await answered();

    expect(shown()).toEqual(ready);
  });

  it('forgets the progress when the project is left, a late answer included', async () => {
    backend.status.mockResolvedValue(idle);
    const { unmount } = renderHook(() => useCodeIndex(root));
    backend.emit?.(scanning);
    unmount();
    await answered();

    expect(shown()).toBeNull();
    expect(backend.unsubscribe).toHaveBeenCalledOnce();
  });
});
