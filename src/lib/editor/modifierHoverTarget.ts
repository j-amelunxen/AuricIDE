import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet } from '@codemirror/view';
import { isModifierHeld } from './modifierPress';

export interface HoverTarget {
  from: number;
  to: number;
}

interface Pointer {
  x: number;
  y: number;
}

/** Answers at once, or later when the answer has to be fetched first. */
type TargetAt = (
  view: EditorView,
  pos: number,
  pointer: Pointer
) => HoverTarget | null | Promise<HoverTarget | null>;

const targetMark = Decoration.mark({ class: 'cm-modifier-target' });

const targetTheme = EditorView.baseTheme({
  // A link is underlined already, so the tint is what tells the target apart.
  '.cm-modifier-target': {
    cursor: 'pointer',
    textDecoration: 'underline',
    backgroundColor: 'color-mix(in srgb, var(--color-primary, #137fec) 18%, transparent)',
    borderRadius: '3px',
  },
});

/**
 * Marks what a Cmd/Ctrl+press would act on while the modifier is held over it.
 * `targetAt` answers for the position under the pointer; no answer, no mark.
 * A later answer is shown only if nothing was asked since: the pointer has not
 * moved on, the modifier is still held and the text is the same.
 */
export function modifierHoverTarget(targetAt: TargetAt): Extension {
  // Its own mark per kind of target: two kinds in one editor (a link, a name)
  // must not clear each other's.
  const setTarget = StateEffect.define<HoverTarget | null>();
  const targetField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(marks, transaction) {
      for (const effect of transaction.effects) {
        if (!effect.is(setTarget)) continue;
        const target = effect.value;
        return target
          ? Decoration.set([targetMark.range(target.from, target.to)])
          : Decoration.none;
      }
      return transaction.docChanged ? Decoration.none : marks;
    },
    provide: (field) => EditorView.decorations.from(field),
  });

  const plugin = ViewPlugin.fromClass(
    class {
      private pointer: Pointer | null = null;
      private shown: HoverTarget | null = null;
      private asked = 0;
      private readonly win: Window | null;

      constructor(private readonly view: EditorView) {
        this.win = view.dom.ownerDocument.defaultView;
        this.win?.addEventListener('keydown', this.onModifier);
        this.win?.addEventListener('keyup', this.onModifier);
        this.win?.addEventListener('blur', this.onBlur);
      }

      update(update: { docChanged: boolean }) {
        if (!update.docChanged) return;
        this.shown = null;
        this.asked += 1;
      }

      destroy() {
        this.asked += 1;
        this.win?.removeEventListener('keydown', this.onModifier);
        this.win?.removeEventListener('keyup', this.onModifier);
        this.win?.removeEventListener('blur', this.onBlur);
      }

      movePointer(pointer: Pointer | null, held: boolean) {
        this.pointer = pointer;
        this.show(held);
      }

      private readonly onModifier = (event: KeyboardEvent) => {
        if (this.pointer) this.show(isModifierHeld(event));
      };

      private readonly onBlur = () => this.show(false);

      private show(held: boolean) {
        const question = (this.asked += 1);
        const pointer = held ? this.pointer : null;
        const pos = pointer && this.view.posAtCoords(pointer);
        const answer = pointer && pos !== null ? targetAt(this.view, pos, pointer) : null;
        if (!(answer instanceof Promise)) return this.mark(answer);
        // Until the answer is in, the mark stays as it is: asking again for the
        // target that is already marked must not make it blink.
        void answer.then((target) => {
          if (question === this.asked) this.mark(target);
        });
      }

      private mark(next: HoverTarget | null) {
        if (next?.from === this.shown?.from && next?.to === this.shown?.to) return;
        this.shown = next;
        this.view.dispatch({ effects: setTarget.of(next) });
      }
    },
    {
      eventHandlers: {
        mousemove(event) {
          this.movePointer({ x: event.clientX, y: event.clientY }, isModifierHeld(event));
        },
        mouseleave() {
          this.movePointer(null, false);
        },
      },
    }
  );
  return [targetField, targetTheme, plugin];
}
