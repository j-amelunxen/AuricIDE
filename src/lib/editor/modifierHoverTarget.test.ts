// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { modifierHoverTarget, type HoverTarget } from './modifierHoverTarget';

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
});

const doc = 'alpha beta gamma';
const word = (name: string): HoverTarget => ({
  from: doc.indexOf(name),
  to: doc.indexOf(name) + name.length,
});

/** A resolver whose answers the test hands out by itself. */
function lateAnswers() {
  const waiting = new Map<number, (target: HoverTarget | null) => void>();
  const targetAt = vi.fn(
    (_view: EditorView, pos: number) =>
      new Promise<HoverTarget | null>((resolve) => waiting.set(pos, resolve))
  );
  const answer = async (pos: number, target: HoverTarget | null) => {
    waiting.get(pos)!(target);
    await Promise.resolve();
  };
  return { targetAt, answer };
}

function createView(targetAt: Parameters<typeof modifierHoverTarget>[0]) {
  view = new EditorView({
    state: EditorState.create({ doc, extensions: modifierHoverTarget(targetAt) }),
  });
  const hit = vi.spyOn(view, 'posAtCoords');
  return {
    marked: () => view!.dom.querySelector('.cm-modifier-target')?.textContent,
    hover: (name: string, metaKey = true) => {
      hit.mockReturnValue(doc.indexOf(name));
      view!.contentDOM.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, metaKey, clientX: 40, clientY: 8 })
      );
      return doc.indexOf(name);
    },
  };
}

describe('modifierHoverTarget with an answer that arrives later', () => {
  it('marks the target once the answer is in', async () => {
    const { targetAt, answer } = lateAnswers();
    const { marked, hover } = createView(targetAt);

    const pos = hover('beta');
    expect(marked()).toBeUndefined();
    await answer(pos, word('beta'));

    expect(marked()).toBe('beta');
    expect(targetAt).toHaveBeenCalledWith(view, pos, { x: 40, y: 8 });
  });

  it('drops the answer for a place the pointer has left', async () => {
    const { targetAt, answer } = lateAnswers();
    const { marked, hover } = createView(targetAt);

    const beta = hover('beta');
    const gamma = hover('gamma');
    await answer(gamma, word('gamma'));
    await answer(beta, word('beta'));

    expect(marked()).toBe('gamma');
  });

  it('drops the answer when the modifier was released meanwhile', async () => {
    const { targetAt, answer } = lateAnswers();
    const { marked, hover } = createView(targetAt);

    const pos = hover('beta');
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Meta', metaKey: false }));
    await answer(pos, word('beta'));

    expect(marked()).toBeUndefined();
  });

  it('drops the answer when the text changed meanwhile', async () => {
    const { targetAt, answer } = lateAnswers();
    const { marked, hover } = createView(targetAt);

    const pos = hover('beta');
    view!.dispatch({ changes: { from: 0, insert: 'x' } });
    await answer(pos, word('beta'));

    expect(marked()).toBeUndefined();
  });

  it('keeps the mark while the same target is asked for again', async () => {
    const { marked, hover } = createView((_view, pos) =>
      pos === doc.indexOf('beta') ? Promise.resolve(word('beta')) : null
    );

    hover('beta');
    await Promise.resolve();
    expect(marked()).toBe('beta');
    hover('beta');
    expect(marked()).toBe('beta');
  });

  it.each([
    ['before', 0],
    ['after', 1],
  ])('shares an editor with another kind of target, listed %s it', (_order, at) => {
    const only = (name: string) =>
      modifierHoverTarget((_view, pos) => (pos === doc.indexOf(name) ? word(name) : null));
    const extensions = [only('gamma')];
    extensions.splice(at, 0, only('beta'));
    view = new EditorView({ state: EditorState.create({ doc, extensions }) });
    const hit = vi.spyOn(view, 'posAtCoords');
    const hover = (name: string) => {
      hit.mockReturnValue(doc.indexOf(name));
      view!.contentDOM.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, metaKey: true }));
      return [...view!.dom.querySelectorAll('.cm-modifier-target')].map((mark) => mark.textContent);
    };

    // Leaving the one kind's target must not take the other kind's mark with it.
    expect(hover('beta')).toEqual(['beta']);
    expect(hover('gamma')).toEqual(['gamma']);
    expect(hover('beta')).toEqual(['beta']);
    expect(hover('alpha')).toEqual([]);
  });
});
