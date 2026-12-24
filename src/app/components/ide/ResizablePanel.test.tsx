import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ResizablePanel } from './ResizablePanel';

describe('ResizablePanel', () => {
  it('renders children', () => {
    render(
      <ResizablePanel direction="horizontal" defaultSize={250} minSize={150}>
        <div data-testid="panel-content">Content</div>
      </ResizablePanel>
    );
    expect(screen.getByTestId('panel-content')).toHaveTextContent('Content');
  });

  it('renders with default width for horizontal panels', () => {
    render(
      <ResizablePanel direction="horizontal" defaultSize={250} minSize={150}>
        <div>Content</div>
      </ResizablePanel>
    );
    const panel = screen.getByTestId('resizable-panel');
    expect(panel.style.width).toBe('250px');
  });

  it('renders with default height for vertical panels', () => {
    render(
      <ResizablePanel direction="vertical" defaultSize={200} minSize={100}>
        <div>Content</div>
      </ResizablePanel>
    );
    const panel = screen.getByTestId('resizable-panel');
    expect(panel.style.height).toBe('200px');
  });

  it('renders drag handle', () => {
    render(
      <ResizablePanel direction="horizontal" defaultSize={250} minSize={150}>
        <div>Content</div>
      </ResizablePanel>
    );
    expect(screen.getByTestId('resize-handle')).toBeInTheDocument();
  });

  it('hides content when collapsed', () => {
    render(
      <ResizablePanel direction="horizontal" defaultSize={250} minSize={150} collapsed>
        <div data-testid="panel-content">Content</div>
      </ResizablePanel>
    );
    const panel = screen.getByTestId('resizable-panel');
    expect(panel.style.width).toBe('0px');
  });

  it('removes active document drag listeners if unmounted mid-drag', () => {
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    const { unmount } = render(
      <ResizablePanel direction="horizontal" defaultSize={250} minSize={150}>
        <div>Content</div>
      </ResizablePanel>
    );
    fireEvent.mouseDown(screen.getByTestId('resize-handle'), { clientX: 250 });
    removeSpy.mockClear();

    unmount();

    const removedTypes = removeSpy.mock.calls.map(([type]) => type);
    expect(removedTypes).toContain('mousemove');
    expect(removedTypes).toContain('mouseup');
    removeSpy.mockRestore();
  });

  describe('with a size given from outside', () => {
    const renderGiven = (props: Partial<Parameters<typeof ResizablePanel>[0]> = {}) =>
      render(
        <ResizablePanel
          direction="horizontal"
          handlePosition="start"
          defaultSize={250}
          size={400}
          minSize={200}
          maxSize={600}
          {...props}
        >
          <div>Content</div>
        </ResizablePanel>
      );

    it('takes that size, not its own', () => {
      renderGiven();
      expect(screen.getByTestId('resizable-panel').style.width).toBe('400px');
    });

    it('reports a drag while it moves and once when it ends, and leaves the size to its owner', () => {
      const onResize = vi.fn();
      const onResizeEnd = vi.fn();
      renderGiven({ onResize, onResizeEnd });

      fireEvent.mouseDown(screen.getByTestId('resize-handle'), { clientX: 500 });
      fireEvent.mouseMove(document, { clientX: 440 });
      fireEvent.mouseMove(document, { clientX: 100 });
      expect(onResize.mock.calls).toEqual([[460], [600]]);
      expect(onResizeEnd).not.toHaveBeenCalled();

      fireEvent.mouseUp(document);
      expect(onResizeEnd).toHaveBeenCalledExactlyOnceWith(600);
      expect(screen.getByTestId('resizable-panel').style.width).toBe('400px');
    });

    it('does not report a press that moved nothing', () => {
      const onResizeEnd = vi.fn();
      renderGiven({ onResizeEnd });

      fireEvent.mouseDown(screen.getByTestId('resize-handle'), { clientX: 500 });
      fireEvent.mouseUp(document);

      expect(onResizeEnd).not.toHaveBeenCalled();
    });
  });

  describe('with a labelled handle', () => {
    const renderLabelled = (onResizeEnd = vi.fn()) => {
      render(
        <ResizablePanel
          direction="horizontal"
          handlePosition="start"
          defaultSize={400}
          minSize={200}
          maxSize={600}
          handleLabel="Resize preview"
          onResizeEnd={onResizeEnd}
        >
          <div>Content</div>
        </ResizablePanel>
      );
      return { onResizeEnd, handle: screen.getByRole('separator', { name: 'Resize preview' }) };
    };

    it('is a separator that can be focused and says its size', () => {
      const { handle } = renderLabelled();

      expect(handle.tabIndex).toBe(0);
      expect(handle).toHaveAttribute('aria-orientation', 'vertical');
      expect(handle).toHaveAttribute('aria-valuenow', '400');
      expect(handle).toHaveAttribute('aria-valuemin', '200');
      expect(handle).toHaveAttribute('aria-valuemax', '600');
    });

    it('moves with the arrow keys, towards the side the handle is on', () => {
      const { handle, onResizeEnd } = renderLabelled();

      fireEvent.keyDown(handle, { key: 'ArrowLeft' });
      expect(screen.getByTestId('resizable-panel').style.width).toBe('416px');
      fireEvent.keyDown(handle, { key: 'ArrowRight' });
      fireEvent.keyDown(handle, { key: 'ArrowRight' });
      expect(screen.getByTestId('resizable-panel').style.width).toBe('384px');
      expect(onResizeEnd).toHaveBeenLastCalledWith(384);
    });

    it('jumps to its limits with Home and End', () => {
      const { handle } = renderLabelled();

      fireEvent.keyDown(handle, { key: 'Home' });
      expect(screen.getByTestId('resizable-panel').style.width).toBe('200px');
      fireEvent.keyDown(handle, { key: 'End' });
      expect(screen.getByTestId('resizable-panel').style.width).toBe('600px');
    });

    it('leaves other keys alone', () => {
      const { handle, onResizeEnd } = renderLabelled();
      const key = fireEvent.keyDown(handle, { key: 'a' });

      expect(key).toBe(true);
      expect(onResizeEnd).not.toHaveBeenCalled();
    });
  });

  it('has a plain handle without a label, outside the tab order', () => {
    render(
      <ResizablePanel direction="horizontal" defaultSize={250} minSize={150}>
        <div>Content</div>
      </ResizablePanel>
    );
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    expect(screen.getByTestId('resize-handle')).not.toHaveAttribute('tabindex');
  });
});
