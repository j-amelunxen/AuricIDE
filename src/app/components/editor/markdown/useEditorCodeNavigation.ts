import { useCallback, useEffect, useRef, useState } from 'react';
import type { Compartment, Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { registerCodeNavigator } from '@/lib/codeNavigation/activeNavigator';
import { isNavigablePath } from '@/lib/codeNavigation/languages';
import { duringScan, presentSymbolResults } from '@/lib/codeNavigation/presentSymbolResults';
import type { SymbolQuestion, SymbolResults } from '@/lib/codeNavigation/types';
import {
  codeNavigationExtension,
  nameStartUnder,
  runCodeNavigation,
} from '@/lib/editor/codeNavigationExtension';
import type { FileLocation } from '@/lib/ide/types';
import { useStore } from '@/lib/store';
import { codeLanguages } from '@/lib/tauri/codeNavigation';
import type { ContextMenuOption } from '@/lib/ui/contextMenu';
import { useAtlasMap, type AtlasMapHost } from './useAtlasMap';

const NO_LANGUAGES: string[] = [];

interface PressMenu {
  x: number;
  y: number;
  /** Where the pressed name starts. */
  pos: number;
  filePath: string | undefined;
}

interface UseEditorCodeNavigationOptions {
  viewRef: React.RefObject<EditorView | null>;
  compartments: React.MutableRefObject<Record<string, Compartment>>;
  filePath?: string;
  /** The text in the editor is that of `filePath`, not still the last file's. */
  textLoaded: boolean;
  onOpenLocation?: (location: FileLocation) => void;
  /** The press menu is about to open. */
  onPressMenu?: () => void;
}

/** The results dialog, with a note where the project scan can still add to the list. */
function showList(results: SymbolResults) {
  const { codeIndexStatus, setSymbolResults } = useStore.getState();
  setSymbolResults(duringScan(results, codeIndexStatus));
}

/**
 * Code navigation for the editor: switches the extension on for the file types
 * the backend lists, and gives it its menu, its result list and the jump. The
 * map that Auric Atlas shows is kept by `useAtlasMap`.
 */
export function useEditorCodeNavigation({
  viewRef,
  compartments,
  filePath,
  textLoaded,
  onOpenLocation,
  onPressMenu,
}: UseEditorCodeNavigationOptions) {
  const [languages, setLanguages] = useState(NO_LANGUAGES);
  const [pressMenu, setPressMenu] = useState<PressMenu | null>(null);

  // The extension is created once, with the first file, and outlives every file
  // switch, so what it calls back into is read at the time of the call.
  const latest = useRef({ filePath, textLoaded, onOpenLocation, onPressMenu });
  useEffect(() => {
    latest.current = { filePath, textLoaded, onOpenLocation, onPressMenu };
  });
  const atlasHost = useRef<AtlasMapHost | null>(null);

  // The list is fetched once per session. Asking with every file costs nothing
  // after that, and finds the backend if it was not there for the first file.
  useEffect(() => {
    let current = true;
    void codeLanguages().then((listed) => {
      if (!current) return;
      setLanguages((known) => (listed.length === 0 && known.length === 0 ? known : listed));
    });
    return () => {
      current = false;
    };
  }, [filePath]);

  const navigable = isNavigablePath(filePath, languages);
  const extension = useRef<Extension | null>(null);
  useEffect(() => {
    extension.current ??= codeNavigationExtension({
      projectRoot: () => useStore.getState().rootPath,
      filePath: () => (latest.current.textLoaded ? (latest.current.filePath ?? null) : null),
      indexState: () => useStore.getState().codeIndexStatus?.state ?? 'none',
      showMenu: (menu) => {
        latest.current.onPressMenu?.();
        setPressMenu({ ...menu, filePath: latest.current.filePath });
      },
      showResults: (results) =>
        presentSymbolResults(results, {
          openLocation: (location) => latest.current.onOpenLocation?.(location),
          showList,
        }),
      followsAtlas: () => atlasHost.current?.followsAtlas() ?? false,
      showAtlas: (answer) => atlasHost.current?.showAtlas(answer),
    });
    viewRef.current?.dispatch({
      effects: compartments.current.codeNavigation.reconfigure(navigable ? extension.current : []),
    });
  }, [viewRef, compartments, navigable]);

  // The command palette reaches the editor through this, and only while it shows a code file.
  useEffect(() => {
    if (!navigable) return;
    registerCodeNavigator((kind) =>
      viewRef.current ? runCodeNavigation(viewRef.current, kind) : false
    );
    return () => registerCodeNavigator(null);
  }, [viewRef, navigable]);

  // Below the effect that puts the extension in place: the map asks through it.
  const atlasMap = useAtlasMap({ viewRef, navigable, hostRef: atlasHost });
  const showNameInAtlas = atlasMap.showName;

  /** The three actions for the name that starts at `pos`. */
  const actionsFor = useCallback(
    (pos: number): ContextMenuOption[] => {
      const run = (kind: SymbolQuestion) => () => {
        if (viewRef.current) runCodeNavigation(viewRef.current, kind, pos);
      };
      return [
        { label: 'Go to Declaration', action: run('declarations') },
        { label: 'Find Usages', action: run('usages') },
        { label: 'Show in Auric Atlas', action: () => showNameInAtlas(pos) },
      ];
    },
    [viewRef, showNameInAtlas]
  );

  /** Where the name at `pos` starts, in a file that can be navigated. */
  const nameStartAt = useCallback(
    (pos: number): number | null =>
      navigable ? (viewRef.current?.state.wordAt(pos)?.from ?? null) : null,
    [viewRef, navigable]
  );

  /** Where the name under the pointer starts; null beside a name. */
  const nameStartUnderPointer = useCallback(
    (pointer: { x: number; y: number }): number | null =>
      navigable && viewRef.current ? nameStartUnder(viewRef.current, pointer) : null,
    [viewRef, navigable]
  );

  return {
    navigable,
    // A menu opened for one file is not an offer for the next one.
    pressMenu: pressMenu?.filePath === filePath ? pressMenu : null,
    closePressMenu: useCallback(() => setPressMenu(null), []),
    actionsFor,
    nameStartAt,
    nameStartUnderPointer,
    /** What Auric Atlas shows beside this file. */
    atlas: { ...atlasMap.panel, showList },
  };
}
