'use client';

import { useState, useEffect, useId, useMemo } from 'react';
import { utf16Column } from '@/lib/codeNavigation/positions';
import type { FileLocation } from '@/lib/ide/types';
import { searchInFiles, type SearchMatch } from '@/lib/tauri/search';
import { LocationList, locationRowId, useLocationListKeys } from './LocationList';
import { SearchPaletteModal } from './SearchPaletteModal';

/** Long enough to collapse a typing burst without feeling laggy. */
const SEARCH_DEBOUNCE_MS = 250;

interface FindInFilesModalProps {
  isOpen: boolean;
  onClose: () => void;
  rootPath: string | null;
  onNavigate: (location: FileLocation) => void;
}

export function FindInFilesModal({ isOpen, onClose, rootPath, onNavigate }: FindInFilesModalProps) {
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [results, setResults] = useState<SearchMatch[]>([]);
  // The query `results` was fetched for. Comparing it to the live `query`
  // derives the loading flag instead of tracking it as its own state.
  const [resultsQuery, setResultsQuery] = useState('');

  const loading = query !== '' && query !== resultsQuery;

  useEffect(() => {
    if (!isOpen || !query || !rootPath) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      searchInFiles(rootPath, query, caseSensitive)
        .then((matches) => {
          if (cancelled) return;
          setResults(matches);
          setResultsQuery(query);
        })
        .catch(() => {
          if (cancelled) return;
          setResults([]);
          setResultsQuery(query);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, query, caseSensitive, rootPath]);

  // The search counts columns in characters; from here on every position is
  // in the editor's UTF-16 units, so the jump can select the match.
  const locations = useMemo(
    () =>
      results.map((match) => ({
        path: match.path,
        line: match.line,
        column: utf16Column(match.lineText, match.column),
        length: resultsQuery.length,
        lineText: match.lineText,
      })),
    [results, resultsQuery]
  );

  const navigate = (location: FileLocation) => {
    onNavigate(location);
    onClose();
  };
  const { selectedIndex, handleKeyDown } = useLocationListKeys(locations, navigate);
  const listId = useId();

  if (!isOpen || !rootPath) return null;

  const listed = query !== '' && !loading && locations.length > 0;

  const fileCount = new Set(results.map((match) => match.path)).size;

  return (
    <SearchPaletteModal
      onClose={onClose}
      ariaLabel="Find in Files"
      overlayId="find-in-files"
      topOffsetClass="pt-[10vh]"
      placeholder="Find in files..."
      query={query}
      onQueryChange={setQuery}
      onKeyDown={handleKeyDown}
      listboxId={listId}
      activeDescendant={listed ? locationRowId(listId, selectedIndex) : undefined}
      headerExtra={
        <button
          type="button"
          aria-pressed={caseSensitive}
          onClick={() => setCaseSensitive((v) => !v)}
          title="Match case"
          className={`shrink-0 px-2 py-0.5 rounded border text-[9px] font-mono uppercase tracking-widest transition-colors ${
            caseSensitive
              ? 'border-primary/50 bg-primary/10 text-primary'
              : 'border-white/10 bg-white/5 text-foreground-muted'
          }`}
        >
          Aa
        </button>
      }
      footerRight={`${results.length} match${results.length === 1 ? '' : 'es'} in ${fileCount} file${fileCount === 1 ? '' : 's'}`}
    >
      {!query ? (
        <div className="px-4 py-8 text-center text-xs text-foreground-muted">
          Type to search file contents across the project.
        </div>
      ) : loading ? (
        <div className="px-4 py-8 text-center text-xs text-foreground-muted">Searching…</div>
      ) : results.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-foreground-muted">
          No matches for &ldquo;<span className="text-foreground">{query}</span>&rdquo;
        </div>
      ) : (
        <LocationList
          label="Matches"
          id={listId}
          locations={locations}
          rootPath={rootPath}
          selectedIndex={selectedIndex}
          onOpen={navigate}
        />
      )}
    </SearchPaletteModal>
  );
}
