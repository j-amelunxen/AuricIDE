// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixtures from '@/lib/codeNavigation/contract.fixtures.json';
import type { AtlasView, CodeIndexStatus } from '@/lib/codeNavigation/types';
import { showInAtlas } from '@/lib/editor/codeNavigationExtension';
import { useStore } from '@/lib/store';
import { useAtlasMap, type AtlasMapHost } from './useAtlasMap';

// The hook decides when a map is asked for and for which place. Asking is the
// extension's part; here it only records what it was asked.
vi.mock('@/lib/editor/codeNavigationExtension', () => ({ showInAtlas: vi.fn(() => true) }));
const asked = vi.mocked(showInAtlas);

const source = 'const alpha = 1;\nconst beta = alpha;\n';
const betaAt = source.indexOf('beta');
const [, scanning, ready] = fixtures.code_index_status as CodeIndexStatus[];
const mapOf = (name: string): AtlasView => ({
  symbol: { name, kind: 'const' },
  declaration: null,
  usedBy: [],
  mentions: [],
});

let view: EditorView;
beforeEach(() => {
  view = new EditorView({ state: EditorState.create({ doc: source }) });
  useStore.setState({ atlasOpen: false, codeIndexStatus: null });
  asked.mockClear();
});
afterEach(() => view.destroy());

function renderAtlasMap() {
  const hostRef: { current: AtlasMapHost | null } = { current: null };
  const viewRef = { current: view };
  const { result } = renderHook(() => useAtlasMap({ viewRef, navigable: true, hostRef }));
  return {
    panel: () => result.current.panel,
    showName: (pos: number) => act(() => result.current.showName(pos)),
    togglePin: () => act(() => result.current.panel.togglePin()),
    /** An answer of the extension, as it hands it over. */
    answer: (map: AtlasView | null | 'loading') => act(() => hostRef.current!.showAtlas(map)),
  };
}
const open = (atlasOpen: boolean) => act(() => useStore.setState({ atlasOpen }));
const scanIs = (codeIndexStatus: CodeIndexStatus) =>
  act(() => useStore.setState({ codeIndexStatus }));
/** The place the last map was asked for: a position, or undefined for the caret. */
const lastAskedAt = () => asked.mock.calls.at(-1)?.[1];

describe('useAtlasMap', () => {
  describe('following the caret', () => {
    it('asks for the caret when the panel opens', () => {
      renderAtlasMap();
      expect(asked).not.toHaveBeenCalled();

      open(true);

      expect(asked).toHaveBeenCalledExactlyOnceWith(view);
    });

    it('asks only for the name when the panel opens for a name asked by hand', () => {
      const { showName } = renderAtlasMap();

      showName(betaAt);

      expect(useStore.getState().atlasOpen).toBe(true);
      expect(asked).toHaveBeenCalledExactlyOnceWith(view, betaAt);
    });

    it('goes back to the caret when it is unpinned, also after a name was asked by hand while it was pinned and closed', () => {
      const { showName, togglePin } = renderAtlasMap();
      open(true);
      togglePin();
      open(false);
      showName(betaAt);
      asked.mockClear();

      togglePin();

      expect(asked).toHaveBeenCalledExactlyOnceWith(view);
    });
  });

  describe('when the project scan ends', () => {
    it('asks again for the name the map was asked for by hand, not for the caret', () => {
      scanIs(scanning);
      const { showName, answer, panel } = renderAtlasMap();
      showName(betaAt + 2);
      answer(mapOf('beta'));
      expect(panel().indexing).toBe(true);
      asked.mockClear();

      scanIs(ready);

      expect(asked).toHaveBeenCalledOnce();
      expect(lastAskedAt()).toBe(betaAt);
    });

    it('asks for the caret where the map follows it', () => {
      scanIs(scanning);
      const { answer } = renderAtlasMap();
      open(true);
      answer(mapOf('alpha'));
      asked.mockClear();

      scanIs(ready);

      expect(asked).toHaveBeenCalledOnce();
      expect(lastAskedAt()).toBeUndefined();
    });

    it('asks for the caret once the map shows another name than the one asked by hand', () => {
      scanIs(scanning);
      const { showName, answer } = renderAtlasMap();
      showName(betaAt);
      answer(mapOf('beta'));
      // The caret moved on to another name, and its map came in.
      answer(mapOf('alpha'));
      asked.mockClear();

      scanIs(ready);

      expect(lastAskedAt()).toBeUndefined();
    });

    it('asks for the caret when the name asked by hand no longer stands at its place', () => {
      scanIs(scanning);
      const { showName, answer } = renderAtlasMap();
      showName(betaAt);
      answer(mapOf('beta'));
      act(() => view.dispatch({ changes: { from: 0, to: source.length, insert: 'let x;' } }));
      asked.mockClear();

      scanIs(ready);

      expect(lastAskedAt()).toBeUndefined();
    });
  });

  describe('when the panel is closed', () => {
    it("forgets its map: opened again it shows the caret's map, or none", () => {
      const { answer, panel } = renderAtlasMap();
      open(true);
      answer(mapOf('alpha'));
      expect(panel().view?.symbol.name).toBe('alpha');

      open(false);
      expect(panel().view).toBeNull();

      // The caret is on no name now: the extension has nothing to hand over.
      open(true);
      expect(panel().view).toBeNull();
    });

    it('drops an answer that comes in after it was closed', () => {
      const { answer, panel } = renderAtlasMap();
      open(true);
      answer('loading');
      open(false);

      answer(mapOf('alpha'));

      expect(panel().view).toBeNull();
      expect(panel().loading).toBe(false);
    });

    it('keeps a pinned map', () => {
      const { answer, togglePin, panel } = renderAtlasMap();
      open(true);
      answer(mapOf('alpha'));
      togglePin();

      open(false);
      open(true);

      expect(panel().view?.symbol.name).toBe('alpha');
    });
  });
});
