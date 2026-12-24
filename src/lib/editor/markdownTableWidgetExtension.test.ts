// @vitest-environment jsdom
import { EditorState, type Extension } from '@codemirror/state';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '@/lib/store';
import { currentFilePathFacet, projectFilesFacet } from './editorFacets';
import { openMarkdownPathFacet } from './markdownLinkExtension';
import { markdownTableWidgetExtension } from './markdownTableWidgetExtension';

const openUrl = vi.hoisted(() => vi.fn(async (_url: string) => {}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }));
vi.mock('@/lib/tauri/clipboard', () => ({ copyToClipboard: vi.fn(async () => true) }));

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
  openUrl.mockClear();
  vi.restoreAllMocks();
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

  it('shows only the rendered table until the caret enters its source', async () => {
    const table = '| Part | Purpose |\n| --- | --- |\n| API | Calls |';
    const doc = `# Parts\n\n${table}\n\nAfter`;
    view = new EditorView({
      state: EditorState.create({
        doc,
        extensions: [markdown({ base: markdownLanguage }), markdownTableWidgetExtension],
      }),
    });
    const sourceShown = () =>
      [...view!.dom.querySelectorAll('.cm-line')].some((line) =>
        line.textContent?.includes('| --- |')
      );

    await vi.waitFor(() => expect(view!.dom.querySelector('td')).toHaveTextContent('API'));
    expect(sourceShown()).toBe(false);
    expect(view.state.doc.toString()).toBe(doc);

    view.dom.querySelector<HTMLButtonElement>('button[aria-label="Edit table source"]')!.click();
    expect(sourceShown()).toBe(true);
    expect(view.state.selection.main.head).toBe(doc.indexOf(table));
    await vi.waitFor(() => expect(view!.dom.querySelector('td')).toHaveTextContent('API'));
    expect(view.dom.querySelector('button[aria-label="Edit table source"]')).toBeNull();

    view.dispatch({ selection: { anchor: doc.length } });
    expect(sourceShown()).toBe(false);
    await vi.waitFor(() => expect(view!.dom.querySelector('td')).toHaveTextContent('API'));
  });

  const table = '| Part | Purpose |\n| --- | --- |\n| API | Calls |';
  const open = (doc: string, extensions: Extension[] = []) =>
    (view = new EditorView({
      state: EditorState.create({
        doc,
        extensions: [
          markdown({ base: markdownLanguage }),
          markdownTableWidgetExtension,
          extensions,
        ],
      }),
    }));
  const sourceShown = () =>
    [...view!.dom.querySelectorAll('.cm-line')].some((line) =>
      line.textContent?.includes('| --- |')
    );

  // What a tab switch does: the next file's text takes the place of all of this one's.
  it.each([
    ['a text that starts and ends with an empty line', '\n# Two\n\nsecond\n', 0],
    ['an empty text', '', 0],
    ['another table', '| Other |\n| --- |\n| Cell |', 1],
  ])('follows a replacement of the whole text by %s', async (_name, next, tables) => {
    open(`# Parts\n\n${table}\n\nAfter`);
    await vi.waitFor(() => expect(view!.dom.querySelector('td')).toHaveTextContent('API'));

    view!.dispatch({ changes: { from: 0, to: view!.state.doc.length, insert: next } });

    expect(view!.state.doc.toString()).toBe(next);
    await vi.waitFor(() => expect(view!.dom.querySelectorAll('table')).toHaveLength(tables));
    expect(view!.dom).not.toHaveTextContent('API');
  });

  it('holds the layout still while the mouse button is down', async () => {
    const doc = `Before\n\n${table}\n\nAfter`;
    open(doc);
    await vi.waitFor(() => expect(view!.dom.querySelector('td')).toHaveTextContent('API'));
    // jsdom lays nothing out: the editor's own press handling is told where the pointer is.
    vi.spyOn(view!, 'posAtCoords').mockReturnValue(0);
    vi.spyOn(view!, 'posAndSideAtCoords').mockReturnValue({ pos: 0, assoc: 1 });

    view!.contentDOM.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })
    );
    // The drag reaches from the first line to the last, across the table.
    view!.dispatch({ selection: { anchor: 0, head: doc.length } });
    expect(sourceShown()).toBe(false);

    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(sourceShown()).toBe(true);
    expect(view!.state.selection.main.to).toBe(doc.length);
  });

  it('closes an open table only when the button is released', async () => {
    const doc = `Before\n\n${table}\n\nAfter`;
    open(doc);
    view!.dispatch({ selection: { anchor: doc.indexOf('API') } });
    expect(sourceShown()).toBe(true);
    vi.spyOn(view!, 'posAtCoords').mockReturnValue(doc.length);
    vi.spyOn(view!, 'posAndSideAtCoords').mockReturnValue({ pos: doc.length, assoc: 1 });

    view!.contentDOM.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })
    );
    view!.dispatch({ selection: { anchor: doc.length } });
    expect(sourceShown()).toBe(true);

    // A release the window did not report shows in the next movement.
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 0 }));
    expect(sourceShown()).toBe(false);
  });

  it('never lets a link in a table take the window to another page', async () => {
    const opened = vi.fn();
    const inProject = '/workspace/docs/guide.md';
    open('| File |\n| --- |\n| [gone](gone.md) [guide](guide.md) [site](https://example.com) |', [
      currentFilePathFacet.of('/workspace/docs/README.md'),
      projectFilesFacet.of([inProject]),
      openMarkdownPathFacet.of(opened),
    ]);
    await vi.waitFor(() => expect(view!.dom.querySelectorAll('a')).toHaveLength(3));
    const followed = (name: string) => {
      const link = [...view!.dom.querySelectorAll('a')].find((a) => a.textContent === name)!;
      // False when the page stopped the browser from following the link.
      return link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    };

    expect(followed('gone')).toBe(false);
    expect(opened).not.toHaveBeenCalled();
    expect(followed('site')).toBe(false);
    expect(followed('guide')).toBe(false);
    expect(opened).toHaveBeenCalledExactlyOnceWith(inProject);
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledExactlyOnceWith('https://example.com'));
  });

  const tableWithLinks = '| Link |\n| --- |\n| [gone](gone.md) [site](https://example.com/a?b=1) |';
  const linkNamed = (name: string) =>
    [...view!.dom.querySelectorAll('a')].find((a) => a.textContent === name)!;
  const press = (name: string, type = 'click') =>
    linkNamed(name).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));

  it('opens a web link in a table in the system browser, and no other link', async () => {
    open(tableWithLinks, [currentFilePathFacet.of('/workspace/docs/README.md')]);
    await vi.waitFor(() => expect(view!.dom.querySelectorAll('a')).toHaveLength(2));

    press('gone');
    await Promise.resolve();
    expect(openUrl).not.toHaveBeenCalled();

    expect(press('site')).toBe(false);
    await vi.waitFor(() =>
      expect(openUrl).toHaveBeenCalledExactlyOnceWith('https://example.com/a?b=1')
    );
  });

  it('says so when the system browser could not be opened', async () => {
    const showToast = vi.spyOn(useStore.getState(), 'showToast');
    openUrl.mockRejectedValueOnce(new Error('no opener'));
    open(tableWithLinks, []);
    await vi.waitFor(() => expect(view!.dom.querySelectorAll('a')).toHaveLength(2));

    press('site');

    await vi.waitFor(() =>
      expect(showToast).toHaveBeenCalledExactlyOnceWith(
        'Could not open the browser. Link copied to clipboard instead.',
        'error'
      )
    );
  });

  it('keeps a press of the middle button from taking the window to the link', async () => {
    open(tableWithLinks, []);
    await vi.waitFor(() => expect(view!.dom.querySelectorAll('a')).toHaveLength(2));

    expect(press('site', 'auxclick')).toBe(false);
    expect(press('gone', 'auxclick')).toBe(false);
    expect(openUrl).not.toHaveBeenCalled();
  });
});
