import {
  EditorSelection,
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Range,
  type Transaction,
} from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap } from '@codemirror/view';

interface SourceBlock {
  from: number;
  to: number;
}

/** A rendering that stands in for its hidden source and offers the way back to it. */
class RenderedBlockWidget extends WidgetType {
  constructor(
    private readonly rendering: WidgetType,
    private readonly editLabel: string
  ) {
    super();
  }

  eq(other: RenderedBlockWidget): boolean {
    return this.editLabel === other.editLabel && this.rendering.eq(other.rendering);
  }

  toDOM(view: EditorView): HTMLElement {
    const block = document.createElement('div');
    block.className = 'cm-rendered-block';
    const editSource = () => {
      view.dispatch({ selection: { anchor: view.posAtDOM(block) } });
      view.focus();
    };
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'flowchart-expand-btn cm-rendered-block-edit';
    edit.textContent = 'Edit';
    edit.setAttribute('aria-label', this.editLabel);
    edit.addEventListener('click', editSource);
    block.addEventListener('dblclick', (event) => {
      // Two quick clicks on a control of the rendering (zoom, a link) are meant for that control.
      const onControl = event.target instanceof Element && event.target.closest('button, a');
      if (!onControl) editSource();
    });
    block.append(edit, this.rendering.toDOM(view));
    return block;
  }

  destroy(dom: HTMLElement): void {
    if (dom.lastElementChild instanceof HTMLElement) this.rendering.destroy(dom.lastElementChild);
  }

  ignoreEvent(event: Event): boolean {
    return this.rendering.ignoreEvent(event);
  }
}

// --- Which selection opens a block ---

const setButtonDown = StateEffect.define<boolean>();

/**
 * The selection that decides which blocks show their source. It is the
 * editor's own, except while the mouse button is down: then it stays what it
 * was before the press. A block that opened or closed under the pointer would
 * move the text the drag is selecting.
 */
const decidingSelection = StateField.define<{ buttonDown: boolean; selection: EditorSelection }>({
  create: (state) => ({ buttonDown: false, selection: state.selection }),
  update(deciding, transaction) {
    let { buttonDown } = deciding;
    for (const effect of transaction.effects) {
      if (effect.is(setButtonDown)) buttonDown = effect.value;
    }
    const selection = buttonDown
      ? deciding.selection.map(transaction.changes)
      : transaction.newSelection;
    const same = buttonDown === deciding.buttonDown && selection.eq(deciding.selection);
    return same ? deciding : { buttonDown, selection };
  },
});

/** True when the transaction may have changed which blocks show their source. */
export function changesOpenBlocks(transaction: Transaction): boolean {
  return (
    transaction.startState.field(decidingSelection, false) !==
    transaction.state.field(decidingSelection, false)
  );
}

/** What a decoration source lists as its input beside its own blocks. */
export const openBlocksInput = decidingSelection;

const holdLayoutWhilePressed = ViewPlugin.fromClass(
  class {
    private readonly win: Window | null;
    private down = false;

    constructor(private readonly view: EditorView) {
      this.win = view.dom.ownerDocument.defaultView;
    }

    press() {
      if (this.down) return;
      this.down = true;
      // On the window: the editor's own handling of the release comes first,
      // while the text is still where the pointer saw it.
      this.win?.addEventListener('mouseup', this.release);
      this.win?.addEventListener('dragend', this.release);
      this.win?.addEventListener('mousemove', this.releaseIfUp);
      this.view.dispatch({ effects: setButtonDown.of(true) });
    }

    destroy() {
      this.stopListening();
    }

    private stopListening() {
      this.down = false;
      this.win?.removeEventListener('mouseup', this.release);
      this.win?.removeEventListener('dragend', this.release);
      this.win?.removeEventListener('mousemove', this.releaseIfUp);
    }

    private readonly release = () => {
      this.stopListening();
      this.view.dispatch({ effects: setButtonDown.of(false) });
    };

    // A release outside the window is not always reported; the next movement shows it.
    private readonly releaseIfUp = (event: MouseEvent) => {
      if (event.buttons === 0) this.release();
    };
  },
  {
    eventObservers: {
      mousedown(event) {
        if (event.button === 0) this.press();
      },
    },
  }
);

// --- Arrow keys ---

/**
 * Moves the caret into the rendered block that starts on the next line (or
 * ends on the previous one), which shows its source. Without this the caret
 * steps over the block, because its lines are not drawn.
 */
function stepIntoRenderedBlock(view: EditorView, forward: boolean): boolean {
  const { state } = view;
  const { main } = state.selection;
  if (state.selection.ranges.length > 1 || !main.empty) return false;

  const line = state.doc.lineAt(main.head);
  const next = line.number + (forward ? 1 : -1);
  if (next < 1 || next > state.doc.lines) return false;
  // Inside a wrapped line the key still has rows of that line to go through.
  const moved = view.moveVertically(main, forward);
  if (state.doc.lineAt(moved.head).number === line.number && moved.head !== main.head) {
    return false;
  }

  const target = state.doc.line(next);
  if (!(view.lineBlockAt(target.from).widget instanceof RenderedBlockWidget)) return false;
  view.dispatch({
    selection: { anchor: Math.min(target.from + (main.head - line.from), target.to) },
    scrollIntoView: true,
    userEvent: 'select',
  });
  return true;
}

const arrowKeysEnterBlocks = Prec.high(
  keymap.of([
    { key: 'ArrowDown', run: (view) => stepIntoRenderedBlock(view, true) },
    { key: 'ArrowUp', run: (view) => stepIntoRenderedBlock(view, false) },
  ])
);

/** What an editor with rendered blocks needs beside their decorations. */
export const renderedBlocks: Extension = [
  decidingSelection,
  holdLayoutWhilePressed,
  arrowKeysEnterBlocks,
];

/**
 * The decoration for a Markdown block that has a rendering (table, diagram).
 * Away from the caret the rendering replaces the source. With the caret in the
 * block the source shows and the rendering follows it, so an edit is visible
 * while it is typed. A block that shares its first or last line with other
 * text keeps its source: hiding whole lines would hide that text too.
 */
export function renderedBlockDecoration(
  state: EditorState,
  block: SourceBlock,
  rendering: WidgetType,
  editLabel: string
): Range<Decoration> {
  const first = state.doc.lineAt(block.from);
  const last = state.doc.lineAt(block.to);
  const selection = state.field(decidingSelection, false)?.selection ?? state.selection;
  const editing = selection.ranges.some((range) => range.from <= last.to && range.to >= first.from);
  const ownsItsLines =
    block.to === last.to && /^[\s>]*$/.test(state.sliceDoc(first.from, block.from));
  if (editing || !ownsItsLines) {
    return Decoration.widget({ block: true, side: 1, widget: rendering }).range(block.to);
  }
  return Decoration.replace({
    block: true,
    widget: new RenderedBlockWidget(rendering, editLabel),
  }).range(first.from, last.to);
}
