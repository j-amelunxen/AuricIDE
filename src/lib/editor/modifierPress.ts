import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

/**
 * Whether the modifier that turns a press into "open this" is held: Cmd or
 * Ctrl. On macOS only Cmd, because Ctrl with the primary button is the
 * context menu there.
 */
export function isModifierHeld(event: { metaKey: boolean; ctrlKey: boolean }): boolean {
  const onMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
  return onMac ? event.metaKey && !event.ctrlKey : event.metaKey || event.ctrlKey;
}

/**
 * The press already acted. The click that follows its release would otherwise
 * reach the editor again, by then showing whatever the press opened.
 */
function swallowClickOfThisPress(win: Window): void {
  const swallow = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
    stopWaiting();
  };
  const stopWaiting = () => {
    win.removeEventListener('click', swallow, true);
    win.removeEventListener('mouseup', onRelease, true);
    win.removeEventListener('mousedown', stopWaiting, true);
    win.removeEventListener('contextmenu', stopWaiting, true);
  };
  // The click comes right behind the release, or not at all: the button went
  // up somewhere else, or the press became a context menu. A click after that
  // belongs to someone else, such as Enter on a menu item.
  const onRelease = () => win.setTimeout(stopWaiting, 0);

  win.addEventListener('click', swallow, true);
  win.addEventListener('mouseup', onRelease, true);
  win.addEventListener('mousedown', stopWaiting, true);
  win.addEventListener('contextmenu', stopWaiting, true);
}

// The last thing the user did in each editor: a press, a key, a context menu.
const lastGesture = new WeakMap<EditorView, Event>();
const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Shift', 'Alt']);

const noteGestures = EditorView.domEventObservers({
  mousedown: (event, view) => void lastGesture.set(view, event),
  contextmenu: (event, view) => void lastGesture.set(view, event),
  keydown(event, view) {
    // Holding the modifier down is part of the press, not something new.
    if (!MODIFIER_KEYS.has(event.key)) lastGesture.set(view, event);
  },
});

/** What a press can do once it knows, later, what it was a press on. */
export interface TakenPress {
  /** False once the user has pressed, typed or opened a menu since: the press is over. */
  isLatest: () => boolean;
  /** Hands the press back: the caret goes where a press without the modifier would put it. */
  placeCaret: () => void;
}

/**
 * Runs `act` for a Cmd/Ctrl press of the primary button, with the document
 * position under the pointer. Acting on the press, not on the click, keeps the
 * caret and the selection where they are: the editor never starts a selection
 * for a press that `act` took. An `act` that has to wait for an answer takes
 * the press and finishes it through `press`.
 */
export function onModifierPress(
  act: (view: EditorView, pos: number, event: MouseEvent, press: TakenPress) => boolean
): Extension {
  const takePresses = EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0 || !isModifierHeld(event)) return false;
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      const press: TakenPress = {
        isLatest: () => lastGesture.get(view) === event,
        placeCaret() {
          if (pos === null) return;
          view.dispatch({ selection: { anchor: pos }, userEvent: 'select.pointer' });
          view.focus();
        },
      };
      if (pos === null || !act(view, pos, event, press)) return false;
      event.preventDefault();
      // The press does not reach the editor, so the focus would stay outside it.
      view.focus();
      const win = view.dom.ownerDocument.defaultView;
      if (win) swallowClickOfThisPress(win);
      return true;
    },
  });
  return [noteGestures, takePresses];
}
