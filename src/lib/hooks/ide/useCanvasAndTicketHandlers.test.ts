// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IDEState } from './liveIDEState';

const mockWriteFile = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockReadFile = vi.hoisted(() => vi.fn().mockResolvedValue(''));
const mockStoreState = vi.hoisted(() => ({
  activeTabId: '/proj/board.canvas' as string | null,
  rootPath: '/proj',
  ocNodes: [
    { id: 'oc-1', type: 'text' as const, text: 'hello', x: 0, y: 0, width: 100, height: 100 },
  ],
  ocEdges: [],
  setObsidianCanvasData: vi.fn((data: { nodes: typeof mockStoreState.ocNodes }) => {
    mockStoreState.ocNodes = data.nodes;
  }),
  addToast: vi.fn(),
}));

vi.mock('@/lib/tauri/fs', () => ({
  writeFile: mockWriteFile,
  readFile: mockReadFile,
}));

vi.mock('@/lib/store', () => ({
  useStore: Object.assign(vi.fn(), {
    getState: () => mockStoreState,
  }),
}));

vi.mock('@/lib/store/persistFeedback', () => ({
  persistInBackground: vi.fn(),
}));

import { useCanvasAndTicketHandlers } from './useCanvasAndTicketHandlers';

describe('useCanvasAndTicketHandlers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockWriteFile.mockReset().mockResolvedValue(undefined);
    mockStoreState.activeTabId = '/proj/board.canvas';
    mockStoreState.ocNodes = [
      { id: 'oc-1', type: 'text', text: 'hello', x: 0, y: 0, width: 100, height: 100 },
    ];
    mockStoreState.ocEdges = [];
    mockStoreState.setObsidianCanvasData.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces rapid canvas drags while updating store immediately and flushes latest on settle', async () => {
    const setCanvasData = vi.fn();
    const state = {
      activeTabId: '/proj/workflow.md',
      rootPath: '/proj',
      canvasEdges: [],
      setCanvasData,
      mindmapData: null,
      setMindmapData: vi.fn(),
    } as unknown as IDEState;

    const { result } = renderHook(() => useCanvasAndTicketHandlers(state, vi.fn()));

    for (let i = 1; i <= 20; i += 1) {
      result.current.handleCanvasNodesChange([
        {
          id: 'n1',
          type: 'agent',
          title: `Step ${i}`,
          description: '',
          position: { x: i * 10, y: 20 },
        },
      ]);
    }

    // Store updates immediately on every drag event, but disk write is debounced.
    expect(setCanvasData).toHaveBeenCalledTimes(20);
    expect(mockWriteFile).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(mockWriteFile).toHaveBeenCalledTimes(1);
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/proj/workflow.md',
      expect.stringContaining('Step 20')
    );
  });

  it('strips mindmap:: prefix from activeTabId before writing mindmap updates and debounces', async () => {
    const setMindmapData = vi.fn();
    const state = {
      activeTabId: 'mindmap::/proj/notes.md',
      rootPath: '/proj',
      canvasEdges: [],
      setCanvasData: vi.fn(),
      mindmapData: { nodes: [], edges: [] },
      setMindmapData,
    } as unknown as IDEState;

    const { result } = renderHook(() => useCanvasAndTicketHandlers(state, vi.fn()));

    result.current.handleMindmapNodesChange([
      {
        id: 'm1',
        content: 'Moved',
        level: 1,
        lineStart: 0,
        lineEnd: 0,
        position: { x: 42, y: 84 },
      },
    ]);

    expect(setMindmapData).toHaveBeenCalledTimes(1);
    expect(mockWriteFile).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(mockWriteFile).toHaveBeenCalledTimes(1);
    expect(mockWriteFile.mock.calls[0][0]).toBe('/proj/notes.md');
  });

  it('debounces rapid obsidian canvas node drags & resizes and flushes pending writes on unmount', async () => {
    const state = {
      activeTabId: '/proj/board.canvas',
      rootPath: '/proj',
      canvasEdges: [],
      setCanvasData: vi.fn(),
      mindmapData: null,
      setMindmapData: vi.fn(),
    } as unknown as IDEState;

    const { result, unmount } = renderHook(() => useCanvasAndTicketHandlers(state, vi.fn()));

    for (let i = 1; i <= 10; i += 1) {
      result.current.handleOcResize('oc-1', 100 + i * 5, 120 + i * 5);
    }
    expect(mockStoreState.setObsidianCanvasData).toHaveBeenCalledTimes(10);
    expect(mockWriteFile).not.toHaveBeenCalled();

    // Unmounting must flush any pending write so edits are never lost.
    unmount();
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockWriteFile).toHaveBeenCalledTimes(1);
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/proj/board.canvas',
      expect.stringContaining('"width": 150')
    );
  });
});
