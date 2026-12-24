'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { fileLabel } from '@/lib/codeNavigation/fileLabel';
import { lineExcerpt } from '@/lib/codeNavigation/lineExcerpt';

/** One result row. Column and length count UTF-16 units; a length sets the hit apart. */
export interface ListedLocation {
  path: string;
  line: number;
  column: number;
  length?: number;
  lineText: string;
  /** Found by the spelling of a name alone. The row says so. */
  candidate?: boolean;
}

const BY_NAME = 'Found by name, not resolved';

/** The id of the row at `index` in the list with the id `listId`. */
export const locationRowId = (listId: string, index: number) => `${listId}-${index}`;

/**
 * Arrow keys and Enter for a result list: driven from a search field, or by
 * the list itself where it takes the focus. The selection starts at the first
 * row again whenever the list is replaced.
 */
export function useLocationListKeys<T>(locations: T[], onOpen: (location: T) => void) {
  const [selection, setSelection] = useState({ list: locations, index: 0 });
  const selectedIndex = selection.list === locations ? selection.index : 0;

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      if (locations.length === 0) return;
      const index = (selectedIndex + step + locations.length) % locations.length;
      setSelection({ list: locations, index });
    } else if (event.key === 'Enter' && locations[selectedIndex]) {
      event.preventDefault();
      onOpen(locations[selectedIndex]);
    }
  };

  return { selectedIndex, handleKeyDown };
}

interface LocationListProps<T extends ListedLocation> {
  /** Names the list for assistive technology. */
  label: string;
  /**
   * The id of the list, where a search field has to point at it and at its
   * rows (`locationRowId`). Without one the list makes its own.
   */
  id?: string;
  /** In the order `resolvedFirst` gives: the rows on screen and the keys then walk the same way. */
  locations: T[];
  rootPath: string | null;
  /** Counted through `locations`, across the file groups. */
  selectedIndex: number;
  onOpen: (location: T) => void;
  /**
   * The keys of a list that takes the focus itself. A list driven from a
   * search field leaves this out: the field has the focus and the keys.
   */
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  /** The list element, for an owner that hands it the focus. */
  listRef?: Ref<HTMLDivElement>;
}

/** Result rows grouped by file: line number and line text, the hit set apart. */
export function LocationList<T extends ListedLocation>({
  label,
  id,
  locations,
  rootPath,
  selectedIndex,
  onOpen,
  onKeyDown,
  listRef,
}: LocationListProps<T>) {
  const ownId = useId();
  const listId = id ?? ownId;
  const files = useMemo(() => {
    // A file's resolved rows and its rows found by name are two groups.
    const groups = new Map<string, { path: string; rows: { location: T; index: number }[] }>();
    locations.forEach((location, index) => {
      const key = `${location.candidate ? 'by-name' : 'resolved'}:${location.path}`;
      const group = groups.get(key) ?? { path: location.path, rows: [] };
      group.rows.push({ location, index });
      groups.set(key, group);
    });
    return Array.from(groups.entries());
  }, [locations]);

  const selectedRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Arrow keys can move the selection out of the scrolled part of the list.
    selectedRow.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedIndex, locations]);

  return (
    <div
      ref={listRef}
      role="listbox"
      id={listId}
      aria-label={label}
      {...(onKeyDown
        ? {
            tabIndex: 0,
            onKeyDown,
            'aria-activedescendant':
              locations.length > 0 ? locationRowId(listId, selectedIndex) : undefined,
          }
        : {})}
    >
      {files.map(([key, { path, rows }]) => {
        const { shown, fileName, folder } = fileLabel(path, rootPath);
        return (
          <div key={key} role="group" aria-label={shown}>
            <div className="flex items-baseline gap-2 px-4 pt-3 pb-1" aria-hidden="true">
              <span className="text-xs font-medium text-foreground truncate">{fileName}</span>
              <span className="text-[10px] text-foreground-muted truncate">{folder}</span>
            </div>
            {rows.map(({ location, index }) => {
              const isSelected = index === selectedIndex;
              const { before, hit, after } = lineExcerpt(
                location.lineText,
                location.column,
                location.length
              );
              return (
                <div
                  key={`${location.line}:${location.column}`}
                  id={locationRowId(listId, index)}
                  ref={isSelected ? selectedRow : undefined}
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => onOpen(location)}
                  className={`flex items-center gap-3 px-4 py-1.5 cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-primary/10 border-l-2 border-primary'
                      : 'hover:bg-white/5 border-l-2 border-transparent'
                  }`}
                >
                  <span className="w-10 shrink-0 text-right text-[10px] font-mono tabular-nums text-foreground-muted">
                    {location.line}
                  </span>
                  <span className="text-xs font-mono text-foreground-muted truncate whitespace-pre">
                    {before}
                    {hit && <mark className="rounded-sm bg-primary/20 text-foreground">{hit}</mark>}
                    {after}
                  </span>
                  {location.candidate && (
                    <span
                      title={BY_NAME}
                      className="ml-auto shrink-0 text-[10px] text-foreground-muted"
                    >
                      <span aria-hidden="true">by name</span>
                      <span className="sr-only">{BY_NAME}</span>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
