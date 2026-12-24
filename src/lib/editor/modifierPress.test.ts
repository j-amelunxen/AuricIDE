// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onModifierPress } from './modifierPress';

let view: EditorView;
let outside: HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc: 'name', extensions: onModifierPress(() => true) }),
  });
  vi.spyOn(view, 'posAtCoords').mockReturnValue(1);
  outside = document.body.appendChild(document.createElement('button'));
});

afterEach(() => {
  view.destroy();
  outside.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const send = (target: EventTarget, type: string, init: MouseEventInit = {}) =>
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
const press = () => send(view.contentDOM, 'mousedown', { metaKey: true, button: 0 });
/** True when the click got through to the page. */
const click = (target: EventTarget) => send(target, 'click');

describe('the click that follows a press that was taken', () => {
  it('is swallowed, once', () => {
    press();
    send(window, 'mouseup');

    expect(click(view.contentDOM)).toBe(false);
    expect(click(view.contentDOM)).toBe(true);
  });

  it("is not waited for after the release: the next click is someone else's", () => {
    press();
    // No click follows this release: the button went up over a menu, or the
    // press was a context menu gesture.
    send(window, 'mouseup');
    vi.advanceTimersByTime(0);

    // Enter on a menu item arrives as a click.
    expect(click(outside)).toBe(true);
  });

  it('is not waited for once the press has become a context menu', () => {
    press();
    send(view.contentDOM, 'contextmenu', { button: 2 });

    expect(click(outside)).toBe(true);
  });

  it('is not waited for after the next press either', () => {
    press();
    send(outside, 'mousedown', { button: 0 });

    expect(click(outside)).toBe(true);
  });
});

describe('a press that was taken', () => {
  it('leaves the focus in the editor, as any press in it does', () => {
    outside.focus();

    press();

    // What the press opens gives the focus back to where it was when it closes.
    expect(view.hasFocus).toBe(true);
  });
});
