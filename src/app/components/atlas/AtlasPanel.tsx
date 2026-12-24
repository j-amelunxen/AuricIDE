'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuricIcon } from '@/app/components/ui/AuricIcon';
import { LocationList, useLocationListKeys } from '@/app/components/ide/LocationList';
import {
  buildAtlasMap,
  type AtlasBox,
  type AtlasMap,
  type AtlasMore,
} from '@/lib/codeNavigation/atlasMap';
import { fileLabel } from '@/lib/codeNavigation/fileLabel';
import { incompleteNote } from '@/lib/codeNavigation/presentSymbolResults';
import type { AtlasView, CodeLocation, SymbolResults } from '@/lib/codeNavigation/types';
import { AtlasMapView } from './AtlasMapView';

export interface AtlasPanelProps {
  /** The map to draw, or null before the caret rested on a name. */
  view: AtlasView | null;
  /** The file in the editor. Its box is marked. */
  openPath: string | undefined;
  rootPath: string | null;
  /** A map is on its way. The one that is shown stays until it arrives. */
  loading: boolean;
  /** The map stays while the caret moves. */
  pinned: boolean;
  /** The map was made while the project was still being scanned: files can be missing from it. */
  indexing: boolean;
  onTogglePin: () => void;
  onClose: () => void;
  onOpenLocation: (location: CodeLocation) => void;
  /** Lists places in the results dialog: the files a large map does not draw. */
  onShowList: (results: SymbolResults) => void;
}

const ICON_BUTTON =
  'flex h-6 w-6 items-center justify-center rounded text-sm transition-colors hover:bg-white/10';

const placeOf = ({ path, line, column }: CodeLocation) => `${path}:${line}:${column}`;

/**
 * One symbol is one map, also when its answer comes in a second time. A
 * symbol is told by where it is declared. Without a declaration, two symbols
 * of one name differ only in the places they are found at.
 */
function symbolKey({ symbol, declaration, usedBy, mentions }: AtlasView): string {
  const where = declaration
    ? placeOf(declaration)
    : [...usedBy, ...mentions].flatMap((file) => file.locations.map(placeOf)).join(' ');
  return `${symbol.name}@${where}`;
}

function PlacesOfBox({
  box,
  rootPath,
  takesFocus,
  onOpen,
  onClose,
}: {
  box: AtlasBox;
  rootPath: string | null;
  /** The list was opened without the pointer: the keys go on in it. */
  takesFocus: boolean;
  onOpen: (location: CodeLocation) => void;
  onClose: () => void;
}) {
  const { selectedIndex, handleKeyDown } = useLocationListKeys(box.locations, onOpen);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (takesFocus) list.current?.focus();
  }, [takesFocus]);

  return (
    <div
      data-testid="atlas-places"
      className="absolute inset-x-2 bottom-2 z-10 flex max-h-[45%] flex-col overflow-hidden rounded-lg border border-white/10 bg-surface shadow-xl"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
    >
      <button
        type="button"
        aria-label="Close the list of places"
        title="Close"
        onClick={onClose}
        className={`${ICON_BUTTON} absolute right-1.5 top-1.5 z-10 text-foreground-muted hover:text-foreground`}
      >
        <AuricIcon name="close" />
      </button>
      <div className="min-h-0 overflow-y-auto pb-1.5">
        <LocationList
          label={`${box.note} in ${box.title}`}
          listRef={list}
          locations={box.locations}
          rootPath={rootPath}
          selectedIndex={selectedIndex}
          onOpen={onOpen}
          onKeyDown={handleKeyDown}
        />
      </div>
    </div>
  );
}

interface ListedPlaces {
  symbol: string;
  boxId: string;
  takesFocus: boolean;
}

/**
 * The box whose places are listed below the map. It belongs to one symbol and
 * goes with it. A box with one place opens it and lists nothing.
 *
 * The pointer opens the first place and lists the others beside it. Without
 * the pointer the box only lists them, and the list takes the focus: a jump
 * hands the focus to the editor, and the list would be out of reach. The same
 * key on the box closes the list again.
 */
function useListedPlaces(
  view: AtlasView | null,
  map: AtlasMap | null,
  panel: React.RefObject<HTMLElement | null>,
  onOpenLocation: (location: CodeLocation) => void
) {
  const symbol = useMemo(() => view && symbolKey(view), [view]);
  const [listed, setListed] = useState<ListedPlaces | null>(null);
  const box =
    map && listed?.symbol === symbol
      ? map.boxes.find((one) => one.id === listed.boxId && one.locations.length > 1)
      : undefined;
  if (listed && !box) setListed(null);

  const activate = useCallback(
    (activated: AtlasBox, byPointer: boolean) => {
      const [first] = activated.locations;
      if (!first || !symbol) return;
      const several = activated.locations.length > 1;
      if (byPointer || !several) onOpenLocation(first);
      setListed((now) => {
        if (!several) return null;
        if (!byPointer && now?.boxId === activated.id) return null;
        return { symbol, boxId: activated.id, takesFocus: !byPointer };
      });
    },
    [symbol, onOpenLocation]
  );

  const boxId = box?.id;
  /** Closed from inside the list: the focus goes back to the box it belongs to. */
  const close = useCallback(() => {
    setListed(null);
    const boxes = panel.current?.querySelectorAll<HTMLElement>('[data-box-id]') ?? [];
    const opener = Array.from(boxes).find((one) => one.dataset.boxId === boxId);
    opener?.querySelector('button')?.focus();
  }, [panel, boxId]);

  return { box, takesFocus: listed?.takesFocus ?? false, activate, close };
}

/** What the map cannot show as boxes: that nothing was found, that places can be missing. */
function notesOn(map: AtlasMap, incomplete: string): string {
  return [map.alone ? `No usages or mentions of ${map.symbol.name} found.` : '', incomplete]
    .filter(Boolean)
    .join(' ');
}

/** The name of the panel, the symbol its map is about, and its two buttons. */
function AtlasHeader({
  symbol,
  pinned,
  onTogglePin,
  onClose,
}: Pick<AtlasPanelProps, 'pinned' | 'onTogglePin' | 'onClose'> & {
  symbol: AtlasView['symbol'] | null;
}) {
  return (
    <header className="flex h-9 shrink-0 items-center gap-2 border-b border-white/10 pl-3 pr-1.5">
      <h2 className="shrink-0 text-[10px] font-bold uppercase tracking-[0.2em] text-foreground-muted">
        Auric Atlas
      </h2>
      {symbol && (
        <>
          <span className="min-w-0 truncate font-mono text-xs text-foreground" title={symbol.name}>
            {symbol.name}
          </span>
          {/* Gives way first in a narrow panel: the name and the buttons matter more. */}
          <span className="min-w-0 shrink-[999] truncate text-[10px] text-foreground-muted">
            {symbol.kind}
          </span>
        </>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          aria-label="Pin this map"
          aria-pressed={pinned}
          title={pinned ? 'Pinned. Click to follow the caret again.' : 'Keep this map'}
          onClick={onTogglePin}
          className={`${ICON_BUTTON} ${
            pinned
              ? 'bg-primary/15 text-primary-light'
              : 'text-foreground-muted hover:text-foreground'
          }`}
        >
          <AuricIcon name="push_pin" />
        </button>
        <button
          type="button"
          aria-label="Close Auric Atlas"
          title="Close"
          onClick={onClose}
          className={`${ICON_BUTTON} text-foreground-muted hover:text-foreground`}
        >
          <AuricIcon name="close" />
        </button>
      </div>
    </header>
  );
}

/**
 * Auric Atlas: the surroundings of one symbol as a small map beside the
 * editor. The declaring file, the files that use the symbol and the documents
 * that mention it are boxes; a box opens its file at the place.
 */
// code-gate: complexity-parameter-count - one destructured props object, not positional parameters
export function AtlasPanel({
  view,
  openPath,
  rootPath,
  loading,
  pinned,
  indexing,
  onTogglePin,
  onClose,
  onOpenLocation,
  onShowList,
}: AtlasPanelProps) {
  const map = useMemo(
    () => view && buildAtlasMap(view, openPath, rootPath),
    [view, openPath, rootPath]
  );
  const panel = useRef<HTMLElement>(null);
  const places = useListedPlaces(view, map, panel, onOpenLocation);
  // A pointer has the hover title for the whole path of a box. The keyboard gets a line.
  const [focused, setFocused] = useState<AtlasBox | null>(null);
  const focusedPath = focused?.locations[0]
    ? fileLabel(focused.locations[0].path, rootPath).shown
    : null;
  const showAll = useCallback((more: AtlasMore) => onShowList(more.results), [onShowList]);
  const notes = map
    ? notesOn(map, incompleteNote({ whileIndexing: indexing, truncated: view?.truncated }))
    : '';

  return (
    <section
      ref={panel}
      aria-label="Auric Atlas"
      data-testid="atlas-panel"
      className="flex h-full min-w-0 flex-col bg-editor-bg"
    >
      <AtlasHeader
        symbol={map && map.symbol}
        pinned={pinned}
        onTogglePin={onTogglePin}
        onClose={onClose}
      />

      <div className="relative flex min-h-0 flex-1 flex-col" aria-busy={loading}>
        {/* There before it has something to say: only then is the change announced. */}
        <span role="status" className="sr-only">
          {loading ? 'Loading map' : ''}
        </span>
        {loading && <div data-testid="atlas-loading" className="atlas-loading" />}

        {map ? (
          <>
            {/* A line of its own above the map, so it never lies over a box. */}
            {notes && (
              <p
                data-testid="atlas-notes"
                className="shrink-0 px-3 pt-2 text-[11px] leading-4 text-foreground-muted"
              >
                {notes}
              </p>
            )}
            <div className="min-h-0 flex-1">
              <AtlasMapView
                map={map}
                listedBoxId={places.box ? places.box.id : null}
                onActivate={places.activate}
                onFocusChange={setFocused}
                onShowList={showAll}
              />
            </div>
            <ul className="sr-only" aria-label={`Map of ${map.symbol.name} as a list`}>
              {map.boxes.map((box) => (
                <li key={box.id}>{box.summary}</li>
              ))}
              {map.more.map((more) => (
                <li key={more.id}>{more.label}</li>
              ))}
            </ul>
            {focusedPath && (
              <p
                data-testid="atlas-path"
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 z-20 truncate border-t border-white/10 bg-editor-bg px-3 py-1 font-mono text-[10px] text-foreground-muted"
              >
                {focusedPath}
              </p>
            )}
            {places.box && (
              <PlacesOfBox
                key={places.box.id}
                box={places.box}
                rootPath={rootPath}
                takesFocus={places.takesFocus}
                onOpen={onOpenLocation}
                onClose={places.close}
              />
            )}
          </>
        ) : (
          <p className="flex flex-1 items-center justify-center px-8 text-center text-xs leading-5 text-foreground-muted">
            Put the caret on a name to see where it is declared, used and mentioned.
          </p>
        )}
      </div>
    </section>
  );
}
