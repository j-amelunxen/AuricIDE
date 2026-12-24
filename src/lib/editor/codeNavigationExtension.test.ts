// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fixtures from '@/lib/codeNavigation/contract.fixtures.json';
import type { AtlasView, CodeOccurrences } from '@/lib/codeNavigation/types';
import {
  codeNavigationExtension,
  nameStartUnder,
  runCodeNavigation,
  showInAtlas,
  type CodeNavigationHost,
} from './codeNavigationExtension';
import { findReferencesKeymap, showReferencesFacet } from './findReferencesExtension';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

// Every question goes through the IPC helper, which imports the backend anew
// for each one. How long that import takes is not in the hands of a test, so
// the questions are counted where they start and where they come back.
const questions = vi.hoisted(() => ({ asked: 0, back: 0, held: 0 }));
vi.mock('@/lib/tauri/invoke', async (importOriginal) => {
  const helper = await importOriginal<typeof import('@/lib/tauri/invoke')>();
  return {
    ...helper,
    invoke: <T>(command: string, args?: Record<string, unknown>) => {
      questions.asked += 1;
      const answer = helper.invoke<T>(command, args);
      const isBack = () => void (questions.back += 1);
      answer.then(isBack, isBack);
      return answer;
    },
  };
});

const { path, text } = fixtures.source;
const outer = { declaration: 12, use: 87 };
const inner = { declaration: 36, use: 62 };
const keyword = text.indexOf('return');
// Between a blank and a brace: no word on either side.
const nowhere = text.indexOf('{');

// The backend of these tests answers every offset of a name with the contract's example for it.
const variables = fixtures.code_occurrences.flatMap((example) => example.result ?? []);
const variableAt = (offset: number): CodeOccurrences | null =>
  variables.find(({ ranges }) => ranges.some(({ from, to }) => from <= offset && offset < to)) ??
  null;
function exampleFor<T>(examples: { offset: number; result: T }[], offset: number) {
  const variable = variableAt(offset);
  return examples.find((example) => variable && variableAt(example.offset) === variable)?.result;
}
/** The map of these tests says which name it is for, and nothing else. */
const mapOf = (offset: number): AtlasView | null =>
  variableAt(offset) && {
    symbol: { name: `name at ${offset}`, kind: 'variable' },
    declaration: null,
    usedBy: [],
    mentions: [],
  };
function contractBackend(command: string, args?: { offset: number }) {
  if (command === 'code_occurrences') return variableAt(args!.offset);
  if (command === 'code_atlas') return mapOf(args!.offset);
  if (command === 'code_declarations')
    return exampleFor(fixtures.code_declarations, args!.offset) ?? [];
  if (command === 'code_usages')
    return exampleFor(fixtures.code_usages, args!.offset) ?? { locations: [] };
  throw new Error(`unhandled invoke: ${command}`);
}

const asked = (command: string) =>
  invoke.mock.calls.filter(([name]) => name === command).map(([name, args]) => [name, args]);
/**
 * Waits until every question that was asked is back, and what follows from its
 * answer is done. A question the test holds back has only to reach the backend.
 */
const answered = async () => {
  do await new Promise((resolve) => setImmediate(resolve));
  while (questions.asked - questions.back > questions.held);
};
/** Holds the answers to `command` back until the test lets them go, in the order they were asked. */
function slow(command: string) {
  const waiting: Array<() => void> = [];
  invoke.mockImplementation(async (name, args) => {
    if (name === command) {
      questions.held += 1;
      await new Promise<void>((go) => waiting.push(go));
    }
    return contractBackend(name, args);
  });
  return {
    answer: async (index: number) => {
      questions.held -= 1;
      waiting[index]();
      await answered();
    },
  };
}
const rest = async (ms = 120) => {
  vi.advanceTimersByTime(ms);
  await answered();
};

let view: EditorView;
let host: { [K in keyof CodeNavigationHost]: ReturnType<typeof vi.fn<CodeNavigationHost[K]>> };

function createView(extensions = [codeNavigationExtension(host)], doc = text) {
  view = new EditorView({
    state: EditorState.create({
      doc,
      extensions,
    }),
  });
  return view;
}

const caretTo = (anchor: number, head = anchor) => view.dispatch({ selection: { anchor, head } });
const marks = () =>
  [...view.dom.querySelectorAll('.cm-code-occurrence')].map((mark) => ({
    at: view.posAtDOM(mark),
    declaration: mark.classList.contains('cm-code-occurrence-declaration'),
  }));
const key = (name: string, modifiers: KeyboardEventInit = {}) =>
  runScopeHandlers(view, new KeyboardEvent('keydown', { key: name, ...modifiers }), 'editor');

function pointerOver(
  pos: number,
  nameBox?: { left: number; right: number },
  held: MouseEventInit = { metaKey: true }
) {
  // jsdom lays nothing out: the position under the pointer and where the name
  // sits on screen are given by the test, also to the editor's own press handling.
  vi.spyOn(view, 'posAtCoords').mockReturnValue(pos);
  vi.spyOn(view, 'posAndSideAtCoords').mockReturnValue({ pos, assoc: 1 });
  vi.spyOn(view, 'coordsAtPos').mockImplementation((_pos, side) => {
    if (!nameBox) return null;
    const x = side === 1 ? nameBox.left : nameBox.right;
    return { left: x, right: x, top: 50, bottom: 70 };
  });
  const send = (type: string) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      ...held,
      clientX: 140,
      clientY: 60,
    });
    view.contentDOM.dispatchEvent(event);
  };
  return { hover: () => void send('mousemove'), press: () => void send('mousedown') };
}
// The editor places the caret for a press it is left with, and not for one that was taken.
const caret = () => view.state.selection.main.head;
const underlined = () => view.dom.querySelector('.cm-modifier-target')?.textContent;

beforeAll(async () => {
  await import('@tauri-apps/api/core');
  await vi.importActual('@tauri-apps/api/core');
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  invoke.mockReset();
  Object.assign(questions, { asked: 0, back: 0, held: 0 });
  invoke.mockImplementation(async (command, args) => contractBackend(command, args));
  // Two questions asked in the same turn import the mocked module at the same
  // time, and only the first of them gets the mock. The other one reaches the
  // real module, which calls this.
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  host = {
    projectRoot: vi.fn(() => '/workspace'),
    filePath: vi.fn<() => string | null>(() => path),
    indexState: vi.fn(() => 'ready'),
    showMenu: vi.fn(),
    showResults: vi.fn(),
    followsAtlas: vi.fn(() => false),
    showAtlas: vi.fn(),
  };
});

afterEach(() => {
  view?.destroy();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('occurrence marks', () => {
  it('marks the variable under the caret 120 ms after it came to rest', async () => {
    createView();
    caretTo(outer.use + 2);

    await rest(119);
    expect(asked('code_occurrences')).toHaveLength(0);
    await rest(1);

    expect(asked('code_occurrences')).toEqual([
      ['code_occurrences', { path, text, offset: outer.use }],
    ]);
    expect(marks()).toEqual([
      { at: outer.declaration, declaration: true },
      { at: outer.use, declaration: false },
    ]);
  });

  it('waits for the caret to rest before it asks', async () => {
    createView();
    caretTo(outer.use);
    await rest(100);
    caretTo(inner.use);
    await rest(100);
    expect(asked('code_occurrences')).toHaveLength(0);

    await rest(20);
    expect(asked('code_occurrences').map(([, args]) => args.offset)).toEqual([inner.use]);
  });

  it('keeps the marks and asks nothing while the caret stays on the same variable', async () => {
    createView();
    caretTo(outer.use);
    await rest();

    caretTo(outer.use + 5);
    caretTo(outer.declaration + 1);
    await rest();

    expect(asked('code_occurrences')).toHaveLength(1);
    expect(marks()).toHaveLength(2);
  });

  it('takes the marks away at once when the caret leaves the variable', async () => {
    createView();
    caretTo(outer.use);
    await rest();

    caretTo(keyword);
    expect(marks()).toEqual([]);
    await rest();
    expect(marks()).toEqual([]);
  });

  it('drops an answer that belongs to an older caret position', async () => {
    const occurrences = slow('code_occurrences');
    createView();
    caretTo(outer.use);
    await rest();

    caretTo(inner.use);
    await occurrences.answer(0);
    expect(marks()).toEqual([]);

    await rest();
    await occurrences.answer(1);
    expect(marks().map((mark) => mark.at)).toEqual([inner.declaration, inner.use]);
  });

  it('drops an answer that belongs to an older document', async () => {
    const occurrences = slow('code_occurrences');
    createView();
    caretTo(outer.use);
    await rest();

    view.dispatch({ changes: { from: text.length, insert: '// more\n' } });
    await occurrences.answer(0);

    expect(marks()).toEqual([]);
  });

  it('takes the marks away when the text changes', async () => {
    createView();
    caretTo(outer.use);
    await rest();

    view.dispatch({ changes: { from: text.length, insert: '\n' } });
    expect(marks()).toEqual([]);
  });

  it('asks nothing while text is selected, and shows no marks beside the selection', async () => {
    createView();
    caretTo(outer.use);
    await rest();

    caretTo(outer.use, outer.use + 5);
    expect(marks()).toEqual([]);
    await rest();
    expect(asked('code_occurrences')).toHaveLength(1);
  });

  it('asks nothing when the caret is not on a word', async () => {
    createView();
    caretTo(text.indexOf('  return') + 1);
    await rest();
    expect(asked('code_occurrences')).toHaveLength(0);
  });
});

describe('Cmd/Ctrl over a name', () => {
  it('underlines a name that has a declaration and asks once per name and document', async () => {
    createView();
    const pointer = pointerOver(outer.use + 3);

    pointer.hover();
    await answered();
    expect(underlined()).toBe('total');
    pointer.hover();
    pointer.hover();
    await answered();

    expect(asked('code_declarations')).toEqual([
      ['code_declarations', { projectRoot: '/workspace', path, text, offset: outer.use }],
    ]);
  });

  it('opens the menu at the pointer on a press, from the answer it already has', async () => {
    createView();
    const pointer = pointerOver(outer.use + 3);
    pointer.hover();
    await answered();

    pointer.press();

    expect(host.showMenu).toHaveBeenCalledExactlyOnceWith({ x: 140, y: 60, pos: outer.use });
    expect(caret()).toBe(0);
    expect(asked('code_declarations')).toHaveLength(1);
  });

  it('opens the menu for a press that is faster than the answer', async () => {
    createView();
    pointerOver(outer.use).press();
    expect(host.showMenu).not.toHaveBeenCalled();

    await answered();
    expect(host.showMenu).toHaveBeenCalledExactlyOnceWith({ x: 140, y: 60, pos: outer.use });
  });

  it('leaves a word without a declaration alone', async () => {
    createView();
    const pointer = pointerOver(keyword + 2);
    pointer.hover();
    await answered();

    pointer.press();

    expect(underlined()).toBeUndefined();
    expect(host.showMenu).not.toHaveBeenCalled();
    expect(caret()).not.toBe(0);
  });

  it('ignores a pointer that is on the line but beside the name', async () => {
    createView();
    const pointer = pointerOver(outer.use + 5, { left: 20, right: 80 });

    pointer.hover();
    await answered();

    pointer.press();

    expect(asked('code_declarations')).toHaveLength(0);
    expect(caret()).not.toBe(0);
  });

  it('takes the press when the pointer is inside the name', async () => {
    createView();
    const pointer = pointerOver(outer.use + 5, { left: 100, right: 160 });
    pointer.hover();
    await answered();
    pointer.press();
    expect(host.showMenu).toHaveBeenCalledOnce();
    expect(caret()).toBe(0);
  });

  it('asks again once the project scan has moved on', async () => {
    // During the scan the import of the name cannot be followed yet.
    host.indexState.mockReturnValue('scanning');
    invoke.mockImplementation(async (command, args) =>
      command === 'code_declarations' ? [] : contractBackend(command, args)
    );
    createView();
    const pointer = pointerOver(outer.use);
    pointer.hover();
    await answered();
    pointer.hover();
    await answered();
    expect(asked('code_declarations')).toHaveLength(1);
    expect(underlined()).toBeUndefined();

    host.indexState.mockReturnValue('ready');
    invoke.mockImplementation(async (command, args) => contractBackend(command, args));
    pointer.hover();
    await answered();

    expect(asked('code_declarations')).toHaveLength(2);
    expect(underlined()).toBe('total');
  });

  it('asks again once the document has changed', async () => {
    createView();
    const pointer = pointerOver(outer.use);
    pointer.hover();
    await answered();

    view.dispatch({ changes: { from: text.length, insert: '\n' } });
    pointer.hover();
    await answered();

    expect(asked('code_declarations')).toHaveLength(2);
  });
});

describe('Go to Declaration and Find Usages', () => {
  it('hands the declaration of the name at a position to the host', async () => {
    createView();

    expect(runCodeNavigation(view, 'declarations', outer.use)).toBe(true);
    await answered();

    expect(host.showResults).toHaveBeenCalledExactlyOnceWith({
      kind: 'declarations',
      name: 'total',
      locations: fixtures.code_declarations[0].result,
    });
  });

  it('asks again for Go to Declaration, also where the hover already has an answer', async () => {
    createView();
    pointerOver(inner.use).hover();
    await answered();

    // The declaration moved in another file meanwhile. This text is the same.
    const moved = [{ ...fixtures.code_declarations[1].result[0], line: 9 }];
    invoke.mockImplementation(async (command, args) =>
      command === 'code_declarations' ? moved : contractBackend(command, args)
    );
    runCodeNavigation(view, 'declarations', inner.use);
    await answered();

    expect(asked('code_declarations')).toHaveLength(2);
    expect(host.showResults.mock.calls[0][0].locations).toEqual(moved);
  });

  it('asks the project for the usages of the name at a position', async () => {
    createView();

    runCodeNavigation(view, 'usages', outer.declaration);
    await answered();

    expect(asked('code_usages')).toEqual([
      ['code_usages', { projectRoot: '/workspace', path, text, offset: outer.declaration }],
    ]);
    expect(host.showResults).toHaveBeenCalledExactlyOnceWith({
      kind: 'usages',
      name: 'total',
      locations: fixtures.code_usages[0].result.locations,
    });
    expect(host.showResults.mock.calls[0][0]).not.toHaveProperty('truncated');
  });

  it('hands over that the backend cut the list of usages', async () => {
    createView();
    invoke.mockImplementation(async (command, args) =>
      command === 'code_usages' ? fixtures.truncated_usages : contractBackend(command, args)
    );

    runCodeNavigation(view, 'usages', outer.declaration);
    await answered();

    expect(host.showResults).toHaveBeenCalledExactlyOnceWith({
      kind: 'usages',
      name: 'total',
      locations: fixtures.truncated_usages.locations,
      truncated: true,
    });
  });

  it('hands over an empty answer too, so the host can say that nothing was found', async () => {
    createView();
    runCodeNavigation(view, 'usages', keyword);
    await answered();
    expect(host.showResults).toHaveBeenCalledExactlyOnceWith({
      kind: 'usages',
      name: 'return',
      locations: [],
    });
  });

  it('sends no project root before a project is open', async () => {
    host.projectRoot.mockReturnValue(null);
    createView();
    runCodeNavigation(view, 'usages', outer.use);
    await answered();
    expect(asked('code_usages')[0][1]).toMatchObject({ projectRoot: null });
  });

  it('drops an answer for a text that has changed meanwhile', async () => {
    createView();
    runCodeNavigation(view, 'usages', outer.use);
    view.dispatch({ changes: { from: text.length, insert: '\n' } });
    await answered();
    expect(host.showResults).not.toHaveBeenCalled();
  });

  it('starts nothing without a name at the caret', async () => {
    createView();
    caretTo(text.indexOf('  return') + 1);
    expect(runCodeNavigation(view, 'declarations')).toBe(false);
    await answered();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('keys', () => {
  const markdownReferences = vi.fn();
  // Listed after the generic bindings, as in the editor: the code file still wins.
  const withGenericKeys = (extensions: ReturnType<typeof codeNavigationExtension>[]) => [
    keymap.of(findReferencesKeymap),
    showReferencesFacet.of(markdownReferences),
    ...extensions,
  ];

  beforeEach(() => markdownReferences.mockReset());

  it('goes to the declaration of the name under the caret on F12', async () => {
    createView(withGenericKeys([codeNavigationExtension(host)]));
    caretTo(inner.use + 1);

    expect(key('F12')).toBe(true);
    await answered();

    expect(host.showResults.mock.calls[0][0]).toMatchObject({
      kind: 'declarations',
      locations: fixtures.code_declarations[1].result,
    });
  });

  it.each([
    ['Shift-F12', 'F12', { shiftKey: true }],
    ['Alt-F7', 'F7', { altKey: true }],
  ])('finds usages on %s in a code file', async (_label, name, modifiers) => {
    createView(withGenericKeys([codeNavigationExtension(host)]));
    caretTo(inner.declaration);

    expect(key(name, modifiers)).toBe(true);
    await answered();

    expect(host.showResults.mock.calls[0][0]).toMatchObject({
      kind: 'usages',
      locations: fixtures.code_usages[1].result.locations,
    });
    expect(markdownReferences).not.toHaveBeenCalled();
  });

  it('leaves Shift-F12 and Alt-F7 to Find All References where the file is not code', async () => {
    createView(withGenericKeys([]));
    caretTo(outer.use);

    expect(key('F12')).toBe(false);
    expect(key('F12', { shiftKey: true })).toBe(true);
    expect(key('F7', { altKey: true })).toBe(true);
    await answered();

    expect(markdownReferences).toHaveBeenCalledTimes(2);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('Auric Atlas', () => {
  const shown = () => host.showAtlas.mock.calls.map(([answer]) => answer);
  const slowMaps = () => slow('code_atlas');

  it('asks for the map with the occurrences, once the caret rests on a name', async () => {
    host.followsAtlas.mockReturnValue(true);
    createView();
    caretTo(outer.use + 2);

    await rest(119);
    expect(asked('code_atlas')).toEqual([]);

    await rest(1);
    expect(asked('code_atlas')).toEqual([
      ['code_atlas', { projectRoot: '/workspace', path, text, offset: outer.use }],
    ]);
    expect(shown()).toEqual(['loading', mapOf(outer.use)]);
  });

  it('does not ask while the map does not follow the caret', async () => {
    createView();
    caretTo(outer.use);
    await rest();

    expect(asked('code_occurrences')).toHaveLength(1);
    expect(asked('code_atlas')).toEqual([]);
    expect(host.showAtlas).not.toHaveBeenCalled();
  });

  it('does not ask again while the caret stays on the same variable', async () => {
    host.followsAtlas.mockReturnValue(true);
    createView();
    caretTo(outer.use);
    await rest();

    caretTo(outer.use + 3);
    await rest();

    expect(asked('code_atlas')).toHaveLength(1);
  });

  it('follows the caret to the next name', async () => {
    host.followsAtlas.mockReturnValue(true);
    createView();
    caretTo(outer.use);
    await rest();
    caretTo(inner.use);
    await rest();

    expect(shown()).toEqual(['loading', mapOf(outer.use), 'loading', mapOf(inner.use)]);
  });

  it('drops a map that arrives after the caret went on to another name', async () => {
    host.followsAtlas.mockReturnValue(true);
    const maps = slowMaps();
    createView();
    caretTo(outer.use);
    await rest();
    caretTo(inner.use);
    await rest();

    await maps.answer(0);
    expect(shown()).toEqual(['loading', 'loading']);

    await maps.answer(1);
    expect(shown()).toEqual(['loading', 'loading', mapOf(inner.use)]);
  });

  it('ends the wait when the only map on its way is no longer wanted', async () => {
    host.followsAtlas.mockReturnValue(true);
    const maps = slowMaps();
    createView();
    caretTo(outer.use);
    await rest();
    // On to a place without a name: nothing new is asked.
    caretTo(nowhere);
    await rest();

    await maps.answer(0);

    expect(shown()).toEqual(['loading', null]);
  });

  it('drops a map for the caret that arrives after the map was pinned', async () => {
    host.followsAtlas.mockReturnValue(true);
    const maps = slowMaps();
    createView();
    caretTo(outer.use);
    await rest();

    host.followsAtlas.mockReturnValue(false);
    await maps.answer(0);

    expect(shown()).toEqual(['loading', null]);
  });

  it('hands on that there is no symbol, so the last map can stay', async () => {
    host.followsAtlas.mockReturnValue(true);
    createView();
    caretTo(keyword);
    await rest();

    expect(shown()).toEqual(['loading', null]);
  });

  it('asks nothing where the caret is on no word at all', async () => {
    host.followsAtlas.mockReturnValue(true);
    createView();
    caretTo(nowhere);
    await rest();

    expect(asked('code_atlas')).toEqual([]);
    expect(host.showAtlas).not.toHaveBeenCalled();
  });

  describe('showInAtlas', () => {
    it('asks at once for the name at a position, also while the map does not follow', async () => {
      createView();
      caretTo(outer.use);
      await rest();

      expect(showInAtlas(view, inner.use + 2)).toBe(true);
      await answered();

      expect(asked('code_atlas')).toEqual([
        ['code_atlas', { projectRoot: '/workspace', path, text, offset: inner.use }],
      ]);
      expect(shown()).toEqual(['loading', mapOf(inner.use)]);
    });

    it('asks for the name under the caret when no position is given', async () => {
      createView();
      caretTo(outer.declaration + 1);

      expect(showInAtlas(view)).toBe(true);
      await answered();

      expect(asked('code_atlas')[0][1]).toMatchObject({ offset: outer.declaration });
    });

    it('asks nothing where there is no name', async () => {
      createView();

      expect(showInAtlas(view, nowhere)).toBe(false);
      await answered();

      expect(asked('code_atlas')).toEqual([]);
    });

    it('asks nothing in an editor without code navigation', () => {
      createView([]);
      expect(showInAtlas(view, outer.use)).toBe(false);
    });

    it('wins over the map of the caret that was still waiting for the caret to rest', async () => {
      host.followsAtlas.mockReturnValue(true);
      createView();
      caretTo(outer.use);
      await rest(60);

      showInAtlas(view, inner.use);
      await rest();

      expect(asked('code_atlas').map(([, args]) => args.offset)).toEqual([inner.use]);
      expect(shown().at(-1)).toEqual(mapOf(inner.use));
      // The marks are the caret's all the same.
      expect(asked('code_occurrences').map(([, args]) => args.offset)).toEqual([outer.use]);
    });

    it('wins over the map of the caret that answers after it', async () => {
      host.followsAtlas.mockReturnValue(true);
      const maps = slowMaps();
      createView();
      caretTo(outer.use);
      await rest();

      showInAtlas(view, inner.use);
      await answered();
      await maps.answer(1);
      await maps.answer(0);

      expect(shown().filter((map) => map !== 'loading')).toEqual([mapOf(inner.use)]);
    });

    it('gives way to the caret again once the caret moves', async () => {
      host.followsAtlas.mockReturnValue(true);
      createView();
      showInAtlas(view, inner.use);
      await answered();

      caretTo(outer.use);
      await rest();

      expect(asked('code_atlas').map(([, args]) => args.offset)).toEqual([inner.use, outer.use]);
      expect(shown().at(-1)).toEqual(mapOf(outer.use));
    });

    it('drops its map when the text changed while it was on its way', async () => {
      const maps = slowMaps();
      createView();
      showInAtlas(view, outer.use);
      view.dispatch({ changes: { from: 0, insert: ' ' } });
      await answered();

      await maps.answer(0);

      expect(shown()).toEqual(['loading', null]);
    });
  });
});

describe('what a question is asked about', () => {
  const MIB = 1024 * 1024;
  const bytes = (file: string) => new TextEncoder().encode(file).length;
  /** A caret on a name that has rested, a hover, a press, a key and a map by hand. */
  async function askEverything() {
    caretTo(outer.use);
    await rest();
    const pointer = pointerOver(outer.use);
    pointer.hover();
    pointer.press();
    key('F12');
    runCodeNavigation(view, 'usages', outer.use);
    showInAtlas(view, outer.use);
    await answered();
  }

  it('sends the text under the path of the file it was read from', async () => {
    host.filePath.mockReturnValue('/workspace/src/other.ts');
    host.followsAtlas.mockReturnValue(true);
    createView();
    await askEverything();

    expect(invoke.mock.calls.length).toBeGreaterThan(4);
    for (const [, args] of invoke.mock.calls) {
      expect(args).toMatchObject({ path: '/workspace/src/other.ts', text });
    }
  });

  it("asks nothing while the text on screen is still the last file's", async () => {
    host.filePath.mockReturnValue(null);
    host.followsAtlas.mockReturnValue(true);
    createView();
    await askEverything();

    expect(invoke).not.toHaveBeenCalled();
    expect(runCodeNavigation(view, 'declarations', outer.use)).toBe(false);
    expect(showInAtlas(view, outer.use)).toBe(false);
    expect(host.showAtlas).not.toHaveBeenCalled();
    // The press was not taken: the editor made its own selection for it.
    expect(view.state.selection.main.empty).toBe(false);
  });

  it('drops every answer that arrives after another file took the editor', async () => {
    host.followsAtlas.mockReturnValue(true);
    createView();
    const backend = ['code_occurrences', 'code_declarations', 'code_usages', 'code_atlas'];
    const waiting: Array<() => void> = [];
    invoke.mockImplementation(async (name, args) => {
      questions.held += 1;
      await new Promise<void>((go) => waiting.push(go));
      return contractBackend(name, args);
    });
    await askEverything();
    expect(new Set(invoke.mock.calls.map(([name]) => name))).toEqual(new Set(backend));

    // Same text, other file: two tabs can hold the same text.
    host.filePath.mockReturnValue('/workspace/src/copy.ts');
    host.showAtlas.mockClear();
    questions.held = 0;
    waiting.forEach((go) => go());
    await answered();

    expect(marks()).toEqual([]);
    expect(host.showMenu).not.toHaveBeenCalled();
    expect(host.showResults).not.toHaveBeenCalled();
    expect(host.showAtlas.mock.calls.every(([answer]) => answer === null)).toBe(true);
    expect(underlined()).toBeUndefined();
  });

  it('drops an answer that arrives after the editor is gone', async () => {
    createView();
    const backend = slow('code_declarations');
    runCodeNavigation(view, 'declarations', outer.use);
    await answered();

    view.destroy();
    await backend.answer(0);

    expect(host.showResults).not.toHaveBeenCalled();
  });

  it('lets the newest question win over an older one that answers later', async () => {
    createView();
    const backend = slow('code_usages');
    runCodeNavigation(view, 'usages', outer.use);
    runCodeNavigation(view, 'usages', inner.use);
    await answered();

    await backend.answer(1);
    await backend.answer(0);

    expect(host.showResults).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ locations: fixtures.code_usages[1].result.locations })
    );
  });

  it.each([
    ['one byte over 1 MiB', false, () => `${text}${' '.repeat(MIB + 1 - bytes(text))}`],
    ['exactly 1 MiB', true, () => `${text}${' '.repeat(MIB - bytes(text))}`],
    // Each of these letters is three bytes in a file and one unit in the editor.
    ['under 1 MiB in letters, over it in bytes', false, () => `${text}${'\u6f22'.repeat(MIB / 3)}`],
  ])('for a text of %s: asked %s', async (_name, isAsked, doc) => {
    host.followsAtlas.mockReturnValue(true);
    createView(undefined, doc());
    await askEverything();

    expect(invoke.mock.calls.length > 0).toBe(isAsked);
    expect(runCodeNavigation(view, 'usages', outer.use)).toBe(isAsked);
  });
});

describe('a press whose answer comes later', () => {
  const another = (type: string, init: object = {}) =>
    view.contentDOM.dispatchEvent(
      type === 'keydown'
        ? new KeyboardEvent(type, { bubbles: true, ...init })
        : new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
    );

  it('puts the caret where a plain press would, once it knows there is no declaration', async () => {
    createView();
    pointerOver(keyword + 2).press();
    expect(caret()).toBe(0);

    await answered();

    expect(host.showMenu).not.toHaveBeenCalled();
    expect(caret()).toBe(keyword + 2);
  });

  it.each([
    ['opened the context menu', () => another('contextmenu', { button: 2 })],
    ['pressed a key', () => another('keydown', { key: 'ArrowDown' })],
    ['pressed the mouse button again', () => another('mousedown', { button: 2 })],
  ])('does nothing when the user has %s meanwhile', async (_name, goOn) => {
    createView();
    const backend = slow('code_declarations');
    pointerOver(outer.use).press();
    pointerOver(keyword + 2).press();
    await answered();
    goOn();
    const before = caret();

    await backend.answer(0);
    await backend.answer(1);

    expect(host.showMenu).not.toHaveBeenCalled();
    expect(caret()).toBe(before);
  });

  it('still acts when only the modifier key is held or let go', async () => {
    createView();
    const backend = slow('code_declarations');
    pointerOver(outer.use).press();
    await answered();
    another('keydown', { key: 'Meta', metaKey: true });

    await backend.answer(0);

    expect(host.showMenu).toHaveBeenCalledOnce();
  });
});

describe('which press is a navigation press', () => {
  const platform = (name: string) =>
    vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue(name);

  it('leaves Ctrl with the primary button to the context menu on macOS', async () => {
    platform('MacIntel');
    createView();
    const pointer = pointerOver(outer.use, undefined, { ctrlKey: true });
    pointer.hover();
    pointer.press();
    await answered();

    expect(invoke).not.toHaveBeenCalled();
    expect(host.showMenu).not.toHaveBeenCalled();
    expect(underlined()).toBeUndefined();
  });

  it('takes Cmd on macOS, and Ctrl everywhere else', async () => {
    platform('MacIntel');
    createView();
    pointerOver(outer.use, undefined, { metaKey: true }).press();
    await answered();
    expect(host.showMenu).toHaveBeenCalledOnce();

    platform('Win32');
    pointerOver(inner.use, undefined, { ctrlKey: true }).press();
    await answered();
    expect(host.showMenu).toHaveBeenCalledTimes(2);
  });
});

describe('the name under the pointer, for a menu', () => {
  const pointer = { x: 140, y: 60 };

  it('is the name the pointer is on', () => {
    createView();
    pointerOver(outer.use + 2, { left: 100, right: 180 });

    expect(nameStartUnder(view, pointer)).toBe(outer.use);
  });

  it('is none beside the last name of a line, as for a press', () => {
    createView();
    pointerOver(outer.use + 2, { left: 40, right: 90 });

    expect(nameStartUnder(view, pointer)).toBeNull();
  });

  it('is none in an editor without code navigation', () => {
    createView([]);
    pointerOver(outer.use + 2, { left: 100, right: 180 });

    expect(nameStartUnder(view, pointer)).toBeNull();
  });
});
