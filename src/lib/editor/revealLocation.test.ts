// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixtures from '@/lib/codeNavigation/contract.fixtures.json';
import { isRevealedLocation, revealLocation } from './revealLocation';

let view: EditorView;
const updates: boolean[] = [];

function createView(doc: string) {
  updates.length = 0;
  view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: EditorView.updateListener.of((update) =>
        updates.push(isRevealedLocation(update))
      ),
    }),
  });
  return view;
}

const selected = () => {
  const { from, to } = view.state.selection.main;
  return { from, text: view.state.sliceDoc(from, to) };
};

afterEach(() => view?.destroy());

describe('revealLocation', () => {
  it.each(fixtures.code_declarations)(
    'selects the name of the contract location for offset $offset',
    ({ result: [location] }) => {
      createView(fixtures.source.text);
      revealLocation(view, location);

      const line = view.state.doc.line(location.line);
      expect(line.text).toBe(location.lineText);
      expect(selected()).toEqual({ from: line.from + location.column - 1, text: 'total' });
    }
  );

  it('counts the column in UTF-16 units, as the editor does', () => {
    createView('first\n// 🙂 total');
    revealLocation(view, { line: 2, column: 7, length: 5 });
    expect(selected().text).toBe('total');
  });

  it('puts the caret at the line start when only a line is given', () => {
    createView('one\ntwo\nthree');
    revealLocation(view, { line: 2 });
    expect(selected()).toEqual({ from: 4, text: '' });
  });

  it('stays inside the document for a line or column that is not there', () => {
    createView('one\ntwo');
    revealLocation(view, { line: 9, column: 40, length: 5 });
    expect(selected()).toEqual({ from: 7, text: '' });

    revealLocation(view, { line: 0 });
    expect(selected()).toEqual({ from: 0, text: '' });
  });

  it('selects the same location again after the caret has moved away', () => {
    createView('one\ntwo\nthree');
    const location = { line: 2, column: 1, length: 3 };

    revealLocation(view, location);
    view.dispatch({ selection: { anchor: 0 } });
    revealLocation(view, location);

    expect(selected()).toEqual({ from: 4, text: 'two' });
  });

  it('scrolls the place into view and marks the update as a jump', () => {
    createView('one\ntwo\nthree');
    const dispatch = vi.spyOn(view, 'dispatch');

    revealLocation(view, { line: 3, column: 1, length: 5 });
    view.dispatch({ selection: { anchor: 0 } });

    const [{ effects, scrollIntoView }] = dispatch.mock.calls[0] as [
      { effects?: unknown; scrollIntoView?: boolean },
    ];
    expect(effects ?? scrollIntoView).toBeTruthy();
    expect(updates).toEqual([true, false]);
  });

  it('takes the focus for a place inside a line, and leaves it alone for a whole line', () => {
    createView('one\ntwo');
    const focus = vi.spyOn(view, 'focus').mockImplementation(() => {});

    revealLocation(view, { line: 2 });
    expect(focus).not.toHaveBeenCalled();
    revealLocation(view, { line: 2, column: 1, length: 3 });
    expect(focus).toHaveBeenCalledOnce();
  });
});
