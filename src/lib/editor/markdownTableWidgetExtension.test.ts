// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { markdownTableWidgetExtension } from './markdownTableWidgetExtension';

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
});

describe('inline Markdown tables', () => {
  it('renders a GFM table after its editable source and ignores fenced table syntax', async () => {
    const table = '| Part | Purpose |\n| --- | --- |\n| `API` | Calls |';
    const doc = `${table}\n\n\`\`\`text\n${table}\n\`\`\``;
    view = new EditorView({
      state: EditorState.create({
        doc,
        extensions: [markdown({ base: markdownLanguage }), markdownTableWidgetExtension],
      }),
    });

    await vi.waitFor(() => expect(view!.dom.querySelectorAll('table')).toHaveLength(1));
    const widget = view.dom.querySelector('table')!;
    expect(widget.querySelector('code')).toHaveTextContent('API');
    expect(widget.closest('.cm-markdown-table')!.previousElementSibling).toHaveTextContent(
      '| `API` | Calls |'
    );
    expect(view.state.doc.toString()).toBe(doc);

    const from = table.indexOf('Calls');
    view.dispatch({ changes: { from, to: from + 5, insert: 'Requests' } });
    await vi.waitFor(() =>
      expect(view!.dom.querySelector('td:last-child')).toHaveTextContent('Requests')
    );
  });

  it('keeps GFM column alignment in a table nested in a list and block quote', async () => {
    view = new EditorView({
      state: EditorState.create({
        doc: '- Note\n\n  > | Name | Total |\n  > | :--- | ---: |\n  > | Classes | 3 |',
        extensions: [markdown({ base: markdownLanguage }), markdownTableWidgetExtension],
      }),
    });

    await vi.waitFor(() => {
      expect(view!.dom.querySelector('td:last-child')).toHaveStyle({ textAlign: 'right' });
    });
  });
});
