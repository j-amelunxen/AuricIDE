import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentXterm } from './AgentXterm';

const mockDispose = vi.fn();
const mockOpen = vi.fn();
const mockUnsubPrefs = vi.fn();
const mockDetachStream = vi.fn();
const mockUnsubResize = vi.fn();
const mockDetachPaste = vi.fn();
const mockDetachDrop = vi.fn();

vi.mock('@xterm/xterm', () => ({
  Terminal: function () {
    return {
      options: {},
      rows: 24,
      cols: 80,
      loadAddon: vi.fn(),
      open: mockOpen,
      attachCustomKeyEventHandler: vi.fn(),
      onData: vi.fn(),
      onResize: vi.fn(() => ({ dispose: vi.fn() })),
      focus: vi.fn(),
      getSelection: () => '',
      selectAll: vi.fn(),
      paste: vi.fn(),
      resize: vi.fn(),
      reset: vi.fn(),
      dispose: mockDispose,
    };
  },
}));

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: function () {
    return { fit: vi.fn(), proposeDimensions: () => ({ rows: 24, cols: 80 }) };
  },
}));

vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

vi.mock('@/lib/config/appConfig', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config/appConfig')>();
  return {
    ...actual,
    subscribeAppPrefs: vi.fn(() => mockUnsubPrefs),
  };
});

let resolveTerminalImport: (() => void) | null = null;

vi.mock('@/lib/tauri/terminal', () => {
  const mod = {
    writeToShell: vi.fn(),
    resizeShell: vi.fn().mockResolvedValue(undefined),
  };
  return mod;
});

vi.mock('@/lib/terminal/agentStream', () => ({
  attachAgentStream: vi.fn(() => ({
    detach: mockDetachStream,
    restored: Promise.resolve(),
  })),
}));

vi.mock('@/lib/terminal/agentMirror', () => ({
  onAgentPtyResize: vi.fn(() => mockUnsubResize),
}));

vi.mock('@/lib/terminal/imageInsert', () => ({
  attachImagePaste: vi.fn(() => mockDetachPaste),
  attachFileDrop: vi.fn(() => mockDetachDrop),
  attachSupervisorImagePaste: vi.fn(() => mockDetachPaste),
  attachSupervisorFileDrop: vi.fn(() => mockDetachDrop),
  absoluteImagePaths: () => [],
  rewriteSupervisorImagePaths: vi.fn(),
}));

describe('AgentXterm unmount lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resolveTerminalImport = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('disposes Terminal and unsubscribes app prefs when unmounted during the 50ms layout settle delay', async () => {
    const { unmount } = render(<AgentXterm agentId="agent-fast-close" />);

    // Let dynamic imports (@xterm/xterm, addon-fit, css) resolve and Terminal open() run
    await vi.advanceTimersByTimeAsync(10);
    expect(mockOpen).toHaveBeenCalledTimes(1);

    // Unmount BEFORE the 50ms settle timer finishes
    unmount();
    await vi.advanceTimersByTimeAsync(100);

    expect(mockDispose).toHaveBeenCalledTimes(1);
    expect(mockUnsubPrefs).toHaveBeenCalledTimes(1);
    expect(resolveTerminalImport).toBeNull();
  });
});
