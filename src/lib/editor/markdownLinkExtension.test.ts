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

describe('Markdown file link navigation', () => {
  it('opens the actual relative target on Cmd+click while allowing ordinary clicks to edit', () => {
    const doc = [
      'More detail is in [Architecture overview](explanation/architecture-overview.md).',
      'See [Missing](explanation/missing.md) and [External](https://example.com/README.md).',
      '`[Example](explanation/architecture-overview.md)`',
    ].join('\n');
    const open = vi.fn();
    const expected = '/customers/educator/docs/explanation/architecture-overview.md';
    view = new EditorView({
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
    const hit = vi.spyOn(view, 'posAtCoords');
    const click = (name: string, metaKey: boolean, button = 0) => {
      hit.mockReturnValue(doc.indexOf(name) + 2);
      view!.contentDOM.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey, button }));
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
});
