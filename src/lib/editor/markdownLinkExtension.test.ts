// @vitest-environment jsdom
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentFilePathFacet, projectFilesFacet } from './editorFacets';
import { markdownLinkExtension, openMarkdownPathFacet } from './markdownLinkExtension';

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
});

const doc = [
  'More detail is in [Architecture overview](explanation/architecture-overview.md).',
  'See [Missing](explanation/missing.md) and [External](https://example.com/README.md).',
  '`[Example](explanation/architecture-overview.md)`',
].join('\n');
const expected = '/customers/educator/docs/explanation/architecture-overview.md';

function createView(open: (path: string) => void, parent?: HTMLElement): EditorView {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        markdown({ base: markdownLanguage }),
        currentFilePathFacet.of('/customers/educator/docs/README.md'),
        projectFilesFacet.of([
          '/customers/another/docs/explanation/architecture-overview.md',
          expected,
        ]),
        openMarkdownPathFacet.of(open),
        markdownLinkExtension,
      ],
    }),
  });
}

describe('Markdown file link navigation', () => {
  it('opens the actual relative target on Cmd+press while allowing ordinary presses to edit', () => {
    const open = vi.fn();
    view = createView(open);
    const hit = vi.spyOn(view, 'posAtCoords');
    const click = (name: string, metaKey: boolean, button = 0) => {
      hit.mockReturnValue(doc.indexOf(name) + 2);
      view!.contentDOM.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true, metaKey, button })
      );
    };

    click('Architecture overview', false);
    click('Architecture overview', true, 2);
    click('Missing', true);
    click('External', true);
    click('Example', true);
    expect(open).not.toHaveBeenCalled();

    click('Architecture overview', true);
    expect(open).toHaveBeenCalledExactlyOnceWith(expected);
    open.mockClear();
    click('explanation/architecture-overview.md', true);
    expect(open).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it('swallows the click that ends a navigating press, so the opened file does not act on it', () => {
    // Attached, because the click is caught on its way down from the window.
    view = createView(vi.fn(), document.body);
    vi.spyOn(view, 'posAtCoords').mockReturnValue(doc.indexOf('Architecture overview') + 2);
    const clicked = vi.fn();
    view.dom.addEventListener('click', clicked);
    const press = () =>
      view!.contentDOM.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true, metaKey: true })
      );
    const click = () => view!.contentDOM.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    press();
    click();
    expect(clicked).not.toHaveBeenCalled();
    click();
    expect(clicked).toHaveBeenCalledOnce();
  });

  it('shows which link a Cmd+press would open, and only while Cmd is held over it', () => {
    view = createView(vi.fn());
    const hit = vi.spyOn(view, 'posAtCoords');
    const marked = () => view!.dom.querySelector('.cm-modifier-target')?.textContent;
    const move = (name: string, metaKey: boolean) => {
      hit.mockReturnValue(doc.indexOf(name) + 2);
      view!.contentDOM.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, metaKey }));
    };
    const key = (type: 'keydown' | 'keyup', metaKey: boolean) =>
      window.dispatchEvent(new KeyboardEvent(type, { key: 'Meta', metaKey }));

    move('Architecture overview', false);
    expect(marked()).toBeUndefined();

    key('keydown', true);
    expect(marked()).toBe('[Architecture overview](explanation/architecture-overview.md)');
    key('keyup', false);
    expect(marked()).toBeUndefined();

    move('explanation/architecture-overview.md', true);
    expect(marked()).toBe('[Architecture overview](explanation/architecture-overview.md)');
    move('Missing', true);
    expect(marked()).toBeUndefined();
    move('External', true);
    expect(marked()).toBeUndefined();
  });
});
