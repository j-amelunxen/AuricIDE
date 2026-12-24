import { Annotation } from '@codemirror/state';
import { EditorView, type ViewUpdate } from '@codemirror/view';
import type { EditorLocation } from '@/lib/ide/types';

const revealed = Annotation.define<true>();

/** True for the update of a jump: its selection was not made by the person at the keyboard. */
export function isRevealedLocation(update: ViewUpdate): boolean {
  return update.transactions.some((transaction) => transaction.annotation(revealed));
}

/**
 * Jumps to a place in the open file. A whole line gets the caret at its start;
 * a place inside a line is selected, centred and given the focus, so typing or
 * the next key acts on it. A line or column the text does not have is clamped.
 */
export function revealLocation(view: EditorView, { line, column, length = 0 }: EditorLocation) {
  const { doc } = view.state;
  const target = doc.line(Math.max(1, Math.min(line, doc.lines)));
  const from = Math.min(target.from + Math.max(0, (column ?? 1) - 1), target.to);
  const to = Math.min(from + Math.max(0, length), target.to);

  view.dispatch({
    selection: { anchor: from, head: to },
    annotations: revealed.of(true),
    ...(column === undefined
      ? { scrollIntoView: true }
      : { effects: EditorView.scrollIntoView(from, { y: 'center' }) }),
  });
  if (column !== undefined) view.focus();
}
