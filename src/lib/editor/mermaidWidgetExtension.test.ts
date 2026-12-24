// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import mermaid from 'mermaid';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { mermaidWidgetExtension, MermaidWidget } from './mermaidWidgetExtension';

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn().mockResolvedValue({ svg: '<svg>mock</svg>' }),
  },
}));

function createView(doc: string): EditorView {
  const state = EditorState.create({
    doc,
    extensions: [mermaidWidgetExtension],
  });
  const container = document.createElement('div');
  return new EditorView({ state, parent: container });
}

describe('mermaidWidgetExtension', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('draws flowcharts with the real mermaid renderer, not the canvas widget', async () => {
    const view = createView('# Title\n```mermaid\ngraph TD\n  A-->B\n```\n');
    await vi.waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(1));
    expect(vi.mocked(mermaid.render).mock.calls[0][1]).toBe('graph TD\n  A-->B');
    view.destroy();
  });

  it('shows only the diagram until the caret enters the fence, also for a diagram that failed', async () => {
    const fence = '```mermaid\ngraph TD\n  A-->B\n```';
    const view = createView(`# Title\n\n${fence}\n\nAfter`);
    const sourceShown = () =>
      [...view.dom.querySelectorAll('.cm-line')].some((line) =>
        line.textContent?.includes('graph TD')
      );
    const edit = () =>
      view.dom.querySelector<HTMLButtonElement>('button[aria-label="Edit diagram source"]');

    await vi.waitFor(() => expect(view.dom.querySelector('.cm-mermaid-widget')).not.toBeNull());
    expect(sourceShown()).toBe(false);

    edit()!.click();
    expect(sourceShown()).toBe(true);
    expect(view.dom.querySelector('.cm-mermaid-widget')).not.toBeNull();
    expect(edit()).toBeNull();

    view.dispatch({ selection: { anchor: view.state.doc.length } });
    expect(sourceShown()).toBe(false);
    view.destroy();
  });

  describe('a drawn diagram whose text changes', () => {
    const fence = '```mermaid\ngraph TD\n  A-->B\n```';
    const doc = `# One\n\ntext\n\n${fence}\n\nend\n`;
    const drawn = () => view.dom.querySelector('.cm-mermaid-widget');
    let view: EditorView;

    beforeEach(async () => {
      view = createView(doc);
      await vi.waitFor(() => expect(drawn()).not.toBeNull());
    });
    afterEach(() => view.destroy());

    // What a tab switch does: the next file's text takes the place of all of this one's.
    it.each([
      ['a text that starts and ends with an empty line', '\n# Two\n\nsecond\n'],
      ['a text without empty lines', '# Two'],
      ['an empty text', ''],
    ])('is dropped when the whole text is replaced by %s', (_name, next) => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } });

      expect(view.state.doc.toString()).toBe(next);
      expect(drawn()).toBeNull();
    });

    it('is dropped when everything is selected and pasted over', () => {
      view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
      view.dispatch(view.state.replaceSelection('\npasted\n'));

      expect(view.state.doc.toString()).toBe('\npasted\n');
      expect(drawn()).toBeNull();
    });

    it('is dropped when it was all of the text', async () => {
      view.destroy();
      view = createView(fence);
      await vi.waitFor(() => expect(drawn()).not.toBeNull());

      view.dispatch({ changes: { from: 0, to: fence.length, insert: '\nnext\n' } });

      expect(view.state.doc.toString()).toBe('\nnext\n');
      expect(drawn()).toBeNull();
    });

    it('is dropped when exactly its fence is replaced', () => {
      const from = doc.indexOf(fence);
      view.dispatch({ changes: { from, to: from + fence.length, insert: 'plain' } });

      expect(drawn()).toBeNull();
    });

    it('stays, in its place, while its source is typed in or text before it changes', () => {
      view.dispatch({ changes: { from: doc.indexOf('A-->B'), insert: 'X' } });
      expect(drawn()).not.toBeNull();

      view.dispatch({ changes: { from: 0, to: '# One'.length, insert: '# A longer title' } });
      expect(drawn()).not.toBeNull();
      const edit = view.dom.querySelector<HTMLButtonElement>(
        'button[aria-label="Edit diagram source"]'
      )!;
      edit.click();
      expect(view.state.doc.lineAt(view.state.selection.main.head).text).toBe('```mermaid');
    });

    it('keeps its source closed for two quick clicks on a zoom button', () => {
      const sourceShown = () =>
        [...view.dom.querySelectorAll('.cm-line')].some((line) =>
          line.textContent?.includes('graph TD')
        );
      const twice = (target: Element) =>
        target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

      twice(view.dom.querySelector('button[aria-label="Zoom in"]')!);
      expect(sourceShown()).toBe(false);

      twice(view.dom.querySelector('.cm-mermaid-viewport')!);
      expect(sourceShown()).toBe(true);
    });
  });

  it('does not dispatch onto a destroyed EditorView when render resolves after destroy', async () => {
    let resolveRender!: (res: { svg: string }) => void;
    vi.mocked(mermaid.render).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRender = resolve;
        }) as never
    );
    const view = createView('```mermaid\ngraph TD\n  X-->Y\n```\n');
    const dispatchSpy = vi.spyOn(view, 'dispatch');
    await vi.waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(1));

    view.destroy();
    resolveRender({ svg: '<svg>late</svg>' });
    await Promise.resolve();
    await Promise.resolve();

    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('caps the SVG cache with LRU eviction at 64 entries', async () => {
    vi.useFakeTimers();
    try {
      const view = createView('# Start');
      for (let i = 0; i < 66; i++) {
        const doc = `\`\`\`mermaid\ngraph TD\n  A${i}-->B${i}\n\`\`\`\n`;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } });
        await vi.advanceTimersByTimeAsync(350);
        expect(mermaid.render).toHaveBeenCalledTimes(i + 1);
      }

      vi.mocked(mermaid.render).mockClear();
      // Entry 65 (most recent) must still be cached (0 renders)
      const recent = '```mermaid\ngraph TD\n  A65-->B65\n```\n';
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: recent } });
      await vi.advanceTimersByTimeAsync(350);
      expect(mermaid.render).toHaveBeenCalledTimes(0);

      // Entry 0 (oldest) was evicted past 64, so it renders again
      const oldest = '```mermaid\ngraph TD\n  A0-->B0\n```\n';
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: oldest } });
      await vi.advanceTimersByTimeAsync(350);
      expect(mermaid.render).toHaveBeenCalledTimes(1);
      view.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('MermaidWidget', () => {
  it('renders SVG content into a DOM element', () => {
    const widget = new MermaidWidget('<svg>test diagram</svg>', null);
    const dom = widget.toDOM();

    expect(dom.classList.contains('cm-mermaid-widget')).toBe(true);
    expect(dom.querySelector('svg')).not.toBeNull();
    expect(dom.innerHTML).toContain('test diagram');
  });

  it('lets the reader zoom a fitted diagram and return to fit', () => {
    const dom = new MermaidWidget('<svg viewBox="0 0 400 600"></svg>', null).toDOM();
    const chart = dom.querySelector('svg')!;
    vi.spyOn(chart, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 300));
    const button = (label: string) =>
      dom.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

    button('Zoom in').click();
    expect(chart.style.width).toBe('250px');
    expect(chart.style.height).toBe('375px');
    button('Reset zoom').click();
    expect(chart.style.width).toBe('');
    expect(chart.style.height).toBe('');
  });

  it('renders error message when error is provided', () => {
    const widget = new MermaidWidget(null, 'Parse error: unexpected token');
    const dom = widget.toDOM();

    expect(dom.classList.contains('cm-mermaid-widget')).toBe(true);
    const errorEl = dom.querySelector('.cm-mermaid-error');
    expect(errorEl).not.toBeNull();
    expect(errorEl!.textContent).toContain('Parse error: unexpected token');
  });

  it('renders loading state when both svg and error are null', () => {
    const widget = new MermaidWidget(null, null);
    const dom = widget.toDOM();

    expect(dom.classList.contains('cm-mermaid-widget')).toBe(true);
    expect(dom.textContent).toContain('Rendering');
  });

  it('compares equal when svg and error match', () => {
    const w1 = new MermaidWidget('<svg>a</svg>', null);
    const w2 = new MermaidWidget('<svg>a</svg>', null);
    expect(w1.eq(w2)).toBe(true);
  });

  it('compares not equal when svg differs', () => {
    const w1 = new MermaidWidget('<svg>a</svg>', null);
    const w2 = new MermaidWidget('<svg>b</svg>', null);
    expect(w1.eq(w2)).toBe(false);
  });

  it('compares not equal when error differs', () => {
    const w1 = new MermaidWidget(null, 'error A');
    const w2 = new MermaidWidget(null, 'error B');
    expect(w1.eq(w2)).toBe(false);
  });
});
