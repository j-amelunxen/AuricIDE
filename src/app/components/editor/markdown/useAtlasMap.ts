import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import type { AtlasView } from '@/lib/codeNavigation/types';
import { showInAtlas, type CodeNavigationHost } from '@/lib/editor/codeNavigationExtension';
import { useStore } from '@/lib/store';

/** What the extension asks of the map and hands to it. */
export type AtlasMapHost = Pick<CodeNavigationHost, 'followsAtlas' | 'showAtlas'>;

interface ShownMap {
  view: AtlasView | null;
  loading: boolean;
  /** The view arrived during the project scan, so files not read yet are missing from it. */
  whileIndexing: boolean;
}

const NO_MAP: ShownMap = { view: null, loading: false, whileIndexing: false };

/**
 * The map as it is after `answer`, which arrived while the project was being
 * scanned or not. Without a symbol at the place, the map that is shown stays.
 */
function afterAnswer(
  shown: ShownMap,
  answer: AtlasView | null | 'loading',
  whileIndexing: boolean
): ShownMap {
  if (answer === 'loading') return { ...shown, loading: true };
  if (!answer) return { ...shown, loading: false };
  return { view: answer, loading: false, whileIndexing };
}

/**
 * Where a map that was asked for by hand at `pos` is asked for again: at that
 * place, as long as the name the map shows still stands there. Otherwise
 * undefined, which is the caret.
 */
function placeAskedByHand(
  view: EditorView,
  pos: number | null,
  shownName: string | undefined
): number | undefined {
  if (pos === null || pos > view.state.doc.length) return undefined;
  const word = view.state.wordAt(pos);
  return word && view.state.sliceDoc(word.from, word.to) === shownName ? word.from : undefined;
}

interface UseAtlasMapOptions {
  viewRef: React.RefObject<EditorView | null>;
  /** The editor shows a code file, and the extension is in place for it. */
  navigable: boolean;
  /**
   * Where the extension finds the map. The extension is older than any one
   * render, so it looks here at the time it has something to ask or to hand over.
   */
  hostRef: React.RefObject<AtlasMapHost | null>;
}

/**
 * The map Auric Atlas shows beside a code file: what is drawn, whether it
 * follows the caret or is pinned, whether the project scan can still add to
 * it, and when the editor is asked for a new one.
 * Call it below the effect that puts the extension in place, because the map
 * asks through the extension.
 */
export function useAtlasMap({ viewRef, navigable, hostRef }: UseAtlasMapOptions) {
  const atlasOpen = useStore((s) => s.atlasOpen);
  const rootPath = useStore((s) => s.rootPath);
  const scanned = useStore((s) => s.codeIndexStatus?.state === 'ready');
  const [map, setMap] = useState(NO_MAP);
  const [pinned, setPinned] = useState(false);
  const followsCaret = atlasOpen && !pinned;

  // A closed panel forgets its map, unless it is pinned: opened again it shows
  // the map of the caret, or none. An answer that comes in late goes the same way.
  if (!atlasOpen && !pinned && map !== NO_MAP) setMap(NO_MAP);

  const show = useCallback<AtlasMapHost['showAtlas']>((answer) => {
    const whileIndexing = useStore.getState().codeIndexStatus?.state === 'scanning';
    setMap((shown) => afterAnswer(shown, answer, whileIndexing));
  }, []);
  useEffect(() => {
    hostRef.current = { followsAtlas: () => followsCaret, showAtlas: show };
  });

  // The map follows the caret from the moment it may: when the panel opens
  // beside a code file, and when it is unpinned. A panel that opens for a name
  // asked by hand does not ask a second time, for the caret. That holds for
  // this one opening, whether or not the map may follow then: a pinned map
  // does not, and unpinning it later still goes to the caret.
  const openedByHand = useRef(false);
  useEffect(() => {
    const byHand = openedByHand.current;
    openedByHand.current = false;
    if (!followsCaret || !navigable || byHand) return;
    if (viewRef.current) showInAtlas(viewRef.current);
  }, [viewRef, atlasOpen, followsCaret, navigable]);

  // A map from during the scan is asked for again when the scan ends, once,
  // and for the symbol it shows: the name asked by hand, or else the caret.
  // A pinned map is not: it stays as it is, with its note.
  const { whileIndexing } = map;
  const shownName = map.view?.symbol.name;
  const askedByHandAt = useRef<number | null>(null);
  const wasScanned = useRef(scanned);
  useEffect(() => {
    const scanEnded = scanned && !wasScanned.current;
    wasScanned.current = scanned;
    const view = viewRef.current;
    if (scanEnded && whileIndexing && followsCaret && view) {
      showInAtlas(view, placeAskedByHand(view, askedByHandAt.current, shownName));
    }
  }, [viewRef, scanned, whileIndexing, followsCaret, shownName]);

  /** Asks for the map of the name that starts at `pos`, and opens the panel for it. */
  const showName = useCallback(
    (pos: number) => {
      if (!viewRef.current) return;
      const { atlasOpen: open, setAtlasOpen } = useStore.getState();
      if (!open) {
        openedByHand.current = true;
        setAtlasOpen(true);
      }
      askedByHandAt.current = pos;
      showInAtlas(viewRef.current, pos);
    },
    [viewRef]
  );

  return {
    showName,
    /** What the panel is given. */
    panel: {
      /** The panel belongs to code files: beside any other file it is not shown. */
      shown: atlasOpen && navigable,
      view: map.view,
      loading: map.loading,
      pinned,
      indexing: whileIndexing,
      rootPath,
      togglePin: useCallback(() => setPinned((now) => !now), []),
      close: useCallback(() => useStore.getState().setAtlasOpen(false), []),
    },
  };
}
