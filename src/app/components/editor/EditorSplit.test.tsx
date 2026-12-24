import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONFIG_KEYS } from '@/lib/config/appConfig';
import { MIN_EDITOR_WIDTH } from '@/lib/editor/splitShare';
import { EditorSplit } from './EditorSplit';

const KEY = APP_CONFIG_KEYS.editorSplitShare;

/** Gives the split a measured width, as the browser would. */
function measureAs(width: number) {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width,
    height: 600,
    top: 0,
    left: 0,
    right: width,
    bottom: 600,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

const renderSplit = (side: React.ReactNode | null = <div data-testid="side">Side</div>) =>
  render(
    <EditorSplit side={side} sideLabel="preview">
      <div data-testid="editor">Editor</div>
    </EditorSplit>
  );

const panelWidth = () => screen.getByTestId('resizable-panel').style.width;

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('EditorSplit', () => {
  it('gives the editor the whole room when there is no side', () => {
    renderSplit(null);

    expect(screen.getByTestId('editor')).toBeInTheDocument();
    expect(screen.queryByTestId('resizable-panel')).not.toBeInTheDocument();
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
  });

  it('shows the side to the right of the editor, at half the room', () => {
    measureAs(1000);
    renderSplit();

    const editor = screen.getByTestId('editor');
    const side = screen.getByTestId('side');
    expect(editor.compareDocumentPosition(side) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panelWidth()).toBe('500px');
  });

  it('has one divider, named after the side, that the keyboard can move', () => {
    measureAs(1000);
    renderSplit();

    const divider = screen.getByRole('separator', { name: 'Resize preview' });
    fireEvent.keyDown(divider, { key: 'ArrowLeft' });

    expect(panelWidth()).toBe('516px');
  });

  it('remembers the width as a share of the room, once the drag ends', () => {
    measureAs(1000);
    renderSplit();

    fireEvent.mouseDown(screen.getByTestId('resize-handle'), { clientX: 500 });
    fireEvent.mouseMove(document, { clientX: 600 });
    expect(panelWidth()).toBe('400px');
    expect(localStorage.getItem(KEY)).toBeNull();

    fireEvent.mouseUp(document);
    expect(localStorage.getItem(KEY)).toBe('0.4');
  });

  it('opens at the remembered share', () => {
    localStorage.setItem(KEY, '0.3');
    measureAs(1000);
    renderSplit();

    expect(panelWidth()).toBe('300px');
  });

  it('keeps the width when the side is swapped for another one', () => {
    measureAs(1000);
    const { rerender } = renderSplit();
    fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowRight' });

    rerender(
      <EditorSplit side={<div data-testid="map">Map</div>} sideLabel="Auric Atlas">
        <div data-testid="editor">Editor</div>
      </EditorSplit>
    );

    expect(screen.getByTestId('map')).toBeInTheDocument();
    expect(screen.getByRole('separator', { name: 'Resize Auric Atlas' })).toBeInTheDocument();
    expect(panelWidth()).toBe('484px');
  });

  it('keeps the editor mounted when the side comes and goes', () => {
    const { rerender } = renderSplit(null);
    const editor = screen.getByTestId('editor');

    rerender(
      <EditorSplit side={<div>Side</div>} sideLabel="preview">
        <div data-testid="editor">Editor</div>
      </EditorSplit>
    );

    expect(screen.getByTestId('editor')).toBe(editor);
  });

  it('gives the side what the editor leaves in a narrow room', () => {
    measureAs(MIN_EDITOR_WIDTH + 220);
    renderSplit();

    expect(panelWidth()).toBe('220px');
    const divider = screen.getByRole('separator');
    fireEvent.keyDown(divider, { key: 'ArrowLeft' });
    expect(panelWidth()).toBe('220px');
  });

  it('leaves the side out where the editor needs the whole room, and brings it back', () => {
    const observers: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      }
    );
    const measured = measureAs(214);
    renderSplit();

    expect(screen.getByTestId('editor')).toBeInTheDocument();
    expect(screen.queryByTestId('side')).not.toBeInTheDocument();
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();

    measured.mockRestore();
    measureAs(1000);
    act(() => observers.forEach((notify) => notify([], {} as ResizeObserver)));

    expect(screen.getByTestId('side')).toBeInTheDocument();
    expect(panelWidth()).toBe('500px');
    vi.unstubAllGlobals();
  });

  it('follows the room when the window changes its size', () => {
    const observers: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      }
    );
    const measured = measureAs(1000);
    renderSplit();
    expect(panelWidth()).toBe('500px');

    measured.mockRestore();
    measureAs(1400);
    act(() => observers.forEach((notify) => notify([], {} as ResizeObserver)));

    expect(panelWidth()).toBe('700px');
    vi.unstubAllGlobals();
  });
});
