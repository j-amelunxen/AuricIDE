import {
  Facet,
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Text,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type {
  AtlasView,
  CodeLocation,
  CodeOccurrences,
  CodeRange,
  SymbolQuestion,
  SymbolResults,
} from '@/lib/codeNavigation/types';
import {
  codeAtlas,
  codeDeclarations,
  codeOccurrences,
  codeUsages,
} from '@/lib/tauri/codeNavigation';
import { modifierHoverTarget } from './modifierHoverTarget';
import { onModifierPress } from './modifierPress';

/** What the editor's surroundings do for code navigation. */
export interface CodeNavigationHost {
  /** The open project, or null before one is open: answers then stay inside the file. */
  projectRoot: () => string | null;
  /**
   * The file the editor's text was read from. Null while the text of a newly
   * opened file has not arrived: what is on screen is then still the last
   * file's text, and nothing is asked about it.
   */
  filePath: () => string | null;
  /**
   * How far the project scan is. An answer kept for hover and press is not
   * reused once this has changed: the index knows more than when it was given.
   */
  indexState: () => string;
  /** Cmd/Ctrl was pressed on the name that starts at `pos`: offer the actions at the pointer. */
  showMenu: (menu: { x: number; y: number; pos: number }) => void;
  /** An answer is in. An empty one is handed over too, so the user is told. */
  showResults: (results: SymbolResults) => void;
  /** Whether the map follows the caret right now: it is open and not pinned. */
  followsAtlas: () => boolean;
  /**
   * A map was asked for (`'loading'`), or the wait is over: with the map, or
   * with null where there is no symbol or the answer came too late. Null
   * leaves the map that is shown as it is.
   */
  showAtlas: (answer: AtlasView | null | 'loading') => void;
}

/** How long the caret has to rest before its occurrences are asked for. */
const OCCURRENCE_DELAY_MS = 120;

const hostFacet = Facet.define<CodeNavigationHost, CodeNavigationHost | null>({
  combine: (values) => values[0] ?? null,
});

/**
 * The word at `pos`. Every question is asked with the offset where it starts,
 * so one name is one question wherever the caret or the pointer touches it.
 */
function nameAt(state: EditorState, pos: number): CodeRange | null {
  const word = state.wordAt(pos);
  return word && { from: word.from, to: word.to };
}

/** The word under the pointer. The line's last word does not reach into the space beside it. */
function nameUnder(view: EditorView, pos: number, pointer: { x: number }): CodeRange | null {
  const name = nameAt(view.state, pos);
  if (!name) return null;
  const start = view.coordsAtPos(name.from, 1);
  const end = view.coordsAtPos(name.to, -1);
  const onOneLine = start && end && start.top === end.top;
  return onOneLine && (pointer.x < start.left || pointer.x > end.right) ? null : name;
}

/**
 * Where the name under the pointer starts, by the rule of the press: a pointer
 * beside the name, in the empty rest of its line, is on no name.
 */
export function nameStartUnder(view: EditorView, pointer: { x: number; y: number }): number | null {
  const pos = view.state.facet(hostFacet) ? view.posAtCoords(pointer) : null;
  return pos === null ? null : (nameUnder(view, pos, pointer)?.from ?? null);
}

// --- What a question is asked about ---

/** The index leaves out a file over this size, in bytes. Nothing is asked about one either. */
const MAX_TEXT_BYTES = 1024 * 1024;

// The text of a document as a question takes it along. Null: too large to ask about.
const textsToAskAbout = new WeakMap<Text, string | null>();

function textToAskAbout(doc: Text): string | null {
  let text = textsToAskAbout.get(doc);
  if (text === undefined) {
    // A unit of the editor's text is one to three bytes in the file.
    text = doc.length > MAX_TEXT_BYTES ? null : doc.toString();
    const mayBeOver = text !== null && text.length * 3 > MAX_TEXT_BYTES;
    if (mayBeOver && new TextEncoder().encode(text!).length > MAX_TEXT_BYTES) text = null;
    textsToAskAbout.set(doc, text);
  }
  return text;
}

// The editors this extension is at work in. One that was closed, or went on
// to a file without code navigation, wants no answers any more.
const atWork = new WeakSet<EditorView>();

/** A file's text as it is now, and whether an answer about it is still wanted when it arrives. */
interface Question {
  path: string;
  text: string;
  /** False once the text was edited, another file took the editor, or the editor is gone. */
  stands: () => boolean;
}

/** Null when nothing can be asked: the file's text is not there yet, or it is too large. */
function questionAbout(view: EditorView, host: CodeNavigationHost): Question | null {
  const { doc } = view.state;
  const path = host.filePath();
  const text = path === null ? null : textToAskAbout(doc);
  if (path === null || text === null) return null;
  return {
    path,
    text,
    stands: () => atWork.has(view) && view.state.doc === doc && host.filePath() === path,
  };
}

// --- Declarations for hover and press: asked once per name, document and state of the scan ---

interface DeclarationAnswer {
  arriving: Promise<CodeLocation[]>;
  locations?: CodeLocation[];
}

// A document is replaced by every edit, so the answers of an older text go with it.
const declarationAnswers = new WeakMap<Text, Map<string, DeclarationAnswer>>();

function declarationsOf(
  view: EditorView,
  host: CodeNavigationHost,
  { path, text }: Question,
  from: number
) {
  const { doc } = view.state;
  const answers = declarationAnswers.get(doc) ?? new Map<string, DeclarationAnswer>();
  declarationAnswers.set(doc, answers);

  // Two tabs with the same text share the document, not the answer.
  const key = `${from}:${host.indexState()}:${path}`;
  let answer = answers.get(key);
  if (!answer) {
    const asked: DeclarationAnswer = {
      arriving: codeDeclarations(host.projectRoot(), path, text, from).then(
        (locations) => (asked.locations = locations)
      ),
    };
    answers.set(key, asked);
    answer = asked;
  }
  return answer;
}

const underlineDeclaredNames = modifierHoverTarget((view, pos, pointer) => {
  const host = view.state.facet(hostFacet);
  const name = host && nameUnder(view, pos, pointer);
  const question = name && questionAbout(view, host);
  if (!host || !name || !question) return null;
  const answer = declarationsOf(view, host, question, name.from);
  if (answer.locations) return answer.locations.length > 0 ? name : null;
  return answer.arriving.then((locations) =>
    question.stands() && locations.length > 0 ? name : null
  );
});

const offerActionsOnPress = onModifierPress((view, pos, event, press) => {
  const host = view.state.facet(hostFacet);
  const name = host && nameUnder(view, pos, { x: event.clientX });
  const question = name && questionAbout(view, host);
  if (!host || !name || !question) return false;

  const offer = () => host.showMenu({ x: event.clientX, y: event.clientY, pos: name.from });
  const answer = declarationsOf(view, host, question, name.from);
  if (answer.locations) {
    if (answer.locations.length > 0) offer();
    return answer.locations.length > 0;
  }
  // A press that is faster than the answer is taken and waits for it. If the
  // answer is that there is nothing to go to, the press is what it would have
  // been without the modifier.
  void answer.arriving.then((locations) => {
    if (!press.isLatest() || !question.stands()) return;
    if (locations.length > 0) offer();
    else press.placeCaret();
  });
  return true;
});

// --- Go to Declaration, Find Usages ---

// Counts the questions of each editor, so that the newest one wins: an older
// answer that arrives after it is not shown over it.
const navigationsAsked = new WeakMap<EditorView, number>();

/**
 * Asks for the declarations or usages of the name at `pos` (the caret unless
 * given) and hands the answer to the host. Always a new question: the answer
 * also depends on other files, which can have changed while this text did not.
 * False when nothing was asked: the file is not a code file, its text cannot
 * be asked about, or there is no name at that place.
 */
export function runCodeNavigation(
  view: EditorView,
  kind: SymbolQuestion,
  pos = view.state.selection.main.head
): boolean {
  const host = view.state.facet(hostFacet);
  const name = host && nameAt(view.state, pos);
  const question = name && questionAbout(view, host);
  if (!host || !name || !question) return false;

  const asked = (navigationsAsked.get(view) ?? 0) + 1;
  navigationsAsked.set(view, asked);
  // Declarations come as a plain list. Usages say beside theirs whether the search was cut.
  const places =
    kind === 'declarations'
      ? codeDeclarations(host.projectRoot(), question.path, question.text, name.from).then(
          (locations) => ({ locations })
        )
      : codeUsages(host.projectRoot(), question.path, question.text, name.from);
  void places.then((found) => {
    if (!question.stands() || navigationsAsked.get(view) !== asked) return;
    host.showResults({ kind, name: question.text.slice(name.from, name.to), ...found });
  });
  return true;
}

// In a code file the key is taken even without a name under the caret.
const keyFor = (kind: SymbolQuestion) => (view: EditorView) => {
  if (!view.state.facet(hostFacet)) return false;
  runCodeNavigation(view, kind);
  return true;
};

// Above the editor's generic bindings: Shift-F12 and Alt-F7 mean Find All
// References there, which stays the answer for every file that is not code.
const navigationKeys = Prec.high(
  keymap.of([
    { key: 'F12', run: keyFor('declarations') },
    { key: 'Shift-F12', run: keyFor('usages') },
    { key: 'Alt-F7', run: keyFor('usages') },
  ])
);

// --- Auric Atlas ---

/** Carries the offset where the name starts whose map is wanted. */
const askForAtlas = StateEffect.define<number>();

/**
 * Asks for the map of the name at `pos` (the caret unless given), at once and
 * whether or not the map follows the caret. False when nothing was asked: the
 * file is not a code file, its text cannot be asked about, or there is no name
 * at that place.
 */
export function showInAtlas(view: EditorView, pos = view.state.selection.main.head): boolean {
  const host = view.state.facet(hostFacet);
  const name = host && questionAbout(view, host) && nameAt(view.state, pos);
  if (!name) return false;
  view.dispatch({ effects: askForAtlas.of(name.from) });
  return true;
}

// --- Occurrence marks ---

const setOccurrences = StateEffect.define<CodeOccurrences>();
const occurrenceMark = Decoration.mark({ class: 'cm-code-occurrence' });
const declarationMark = Decoration.mark({
  class: 'cm-code-occurrence cm-code-occurrence-declaration',
});

function drawOccurrences({ ranges, declaration }: CodeOccurrences): DecorationSet {
  const isDeclaration = (range: CodeRange) =>
    range.from === declaration?.from && range.to === declaration.to;
  return Decoration.set(
    ranges.map((range) =>
      (isDeclaration(range) ? declarationMark : occurrenceMark).range(range.from, range.to)
    ),
    true
  );
}

function caretOnMark(marks: DecorationSet, state: EditorState): boolean {
  const { main } = state.selection;
  let onMark = false;
  if (main.empty) marks.between(main.head, main.head, () => void (onMark = true));
  return onMark;
}

// The marks belong to the variable under the caret: they go with the first
// edit, selection or caret movement that leaves it, not with the next answer.
const occurrenceField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setOccurrences)) return drawOccurrences(effect.value);
    }
    if (transaction.docChanged) return Decoration.none;
    if (transaction.selection && !caretOnMark(marks, transaction.state)) return Decoration.none;
    return marks;
  },
  provide: (field) => EditorView.decorations.from(field),
});

// What follows the caret: the occurrence marks and, while it is open, the map.
// Both are asked for at the same moment and go stale by the same rule.
const caretRequests = ViewPlugin.fromClass(
  class {
    private timer: ReturnType<typeof setTimeout> | undefined;
    // Counts up with every edit and caret movement, so an answer knows whether it is still wanted.
    private asked = 0;
    // The newest map question. The answer to an older one is not shown.
    private mapsAsked = 0;
    // A map was asked for by hand since the caret last moved: the map is that
    // name's, and the caret coming to rest does not ask for its own.
    private mapIsByHand = false;

    constructor(private readonly view: EditorView) {
      atWork.add(view);
      this.waitForRest();
    }

    update(update: ViewUpdate) {
      for (const transaction of update.transactions) {
        for (const effect of transaction.effects) {
          if (effect.is(askForAtlas)) this.askForMap(effect.value, 'on request');
        }
      }
      if (!update.docChanged && !update.selectionSet) return;
      // Still on the marked variable: the answer would be the one already drawn.
      if (update.state.field(occurrenceField).size > 0) return;
      this.waitForRest();
    }

    destroy() {
      atWork.delete(this.view);
      this.asked += 1;
      clearTimeout(this.timer);
    }

    private waitForRest() {
      this.asked += 1;
      this.mapIsByHand = false;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.ask(), OCCURRENCE_DELAY_MS);
    }

    private ask() {
      const { state } = this.view;
      const { main } = state.selection;
      // A selection has the editor's own match highlight; occurrences stay out of its way.
      const name = main.empty ? nameAt(state, main.head) : null;
      const host = state.facet(hostFacet);
      const question = name && host && questionAbout(this.view, host);
      if (!name || !question) return;

      const asked = this.asked;
      void codeOccurrences(question.path, question.text, name.from).then((occurrences) => {
        if (!occurrences || asked !== this.asked || !question.stands()) return;
        this.view.dispatch({ effects: setOccurrences.of(occurrences) });
      });
      if (!this.mapIsByHand) this.askForMap(name.from, 'for the caret');
    }

    private askForMap(from: number, why: 'for the caret' | 'on request') {
      const host = this.view.state.facet(hostFacet);
      const wanted = () => why === 'on request' || host?.followsAtlas();
      const question = host && wanted() && questionAbout(this.view, host);
      if (!host || !question) return;

      const asked = this.asked;
      const mapAsked = (this.mapsAsked += 1);
      this.mapIsByHand = why === 'on request';
      host.showAtlas('loading');
      void codeAtlas(host.projectRoot(), question.path, question.text, from).then((atlas) => {
        // An older question leaves the panel to the newest one.
        if (mapAsked !== this.mapsAsked) return;
        const wantedStill = asked === this.asked && question.stands() && wanted();
        // Not wanted any more, and no newer map is coming: the wait is over all the same.
        host.showAtlas(wantedStill ? atlas : null);
      });
    }
  }
);

const occurrenceTheme = EditorView.baseTheme({
  // A neutral tint with a line in the accent colour: the selection is a filled
  // accent block, the search match an outlined one, and this is neither. The
  // line is what has to be seen, so it is drawn at full strength; a use has a
  // thin one, the declaration a thick one.
  '.cm-code-occurrence': {
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderRadius: '2px',
    boxShadow: 'inset 0 -1px 0 var(--primary-light)',
  },
  '.cm-code-occurrence-declaration': {
    backgroundColor: 'rgba(var(--primary-rgb), 0.12)',
    boxShadow: 'inset 0 -2px 0 rgb(var(--primary-rgb))',
  },
});

/**
 * Code navigation for one editor: occurrence marks for the variable under the
 * caret, an underline and a menu on Cmd/Ctrl, the keys F12 (declaration),
 * Shift-F12 and Alt-F7 (usages), and the map of the name under the caret for
 * Auric Atlas. Meant for the file types the backend lists.
 */
export function codeNavigationExtension(host: CodeNavigationHost): Extension {
  return [
    hostFacet.of(host),
    occurrenceField,
    caretRequests,
    occurrenceTheme,
    underlineDeclaredNames,
    offerActionsOnPress,
    navigationKeys,
  ];
}
