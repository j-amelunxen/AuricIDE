'use client';

import { useId, useMemo, useState } from 'react';
import { incompleteNote } from '@/lib/codeNavigation/presentSymbolResults';
import { resolvedFirst } from '@/lib/codeNavigation/resolvedFirst';
import type { CodeLocation, SymbolResults } from '@/lib/codeNavigation/types';
import { LocationList, locationRowId, useLocationListKeys } from './LocationList';
import { SearchPaletteModal } from './SearchPaletteModal';

interface SymbolResultsModalProps {
  /** The answer to list, or null while there is none to show. */
  results: SymbolResults | null;
  rootPath: string | null;
  onClose: () => void;
  onNavigate: (location: CodeLocation) => void;
}

/**
 * How many rows the dialog draws. A longer list says how many it left out;
 * the filter looks through all of them.
 */
const MAX_ROWS = 500;

const WORDING = {
  usages: { title: 'Usages', one: 'usage', many: 'usages', none: 'No usages' },
  declarations: {
    title: 'Declarations',
    one: 'declaration',
    many: 'declarations',
    none: 'No declaration',
  },
  mentions: { title: 'Mentions', one: 'mention', many: 'mentions', none: 'No mentions' },
} as const;

function countLabel(shown: CodeLocation[], all: CodeLocation[], kind: SymbolResults['kind']) {
  const { one, many } = WORDING[kind];
  const noun = all.length === 1 ? one : many;
  if (shown.length !== all.length) return `${shown.length} of ${all.length} ${noun}`;
  const files = new Set(all.map((location) => location.path)).size;
  return `${all.length} ${noun} in ${files} file${files === 1 ? '' : 's'}`;
}

function ResultsDialog({
  results,
  rootPath,
  onClose,
  onNavigate,
}: SymbolResultsModalProps & { results: SymbolResults }) {
  const [filter, setFilter] = useState('');
  const { kind, name } = results;
  const note = incompleteNote(results);
  const wording = WORDING[kind];

  const locations = useMemo(() => resolvedFirst(results.locations), [results.locations]);

  const shown = useMemo(() => {
    const wanted = filter.trim().toLowerCase();
    if (!wanted) return locations;
    return locations.filter(
      ({ path, lineText }) =>
        path.toLowerCase().includes(wanted) || lineText.toLowerCase().includes(wanted)
    );
  }, [locations, filter]);

  const open = (location: CodeLocation) => {
    onNavigate(location);
    onClose();
  };
  const drawn = useMemo(() => shown.slice(0, MAX_ROWS), [shown]);
  const { selectedIndex, handleKeyDown } = useLocationListKeys(drawn, open);
  const listId = useId();
  const title = `${wording.title} of ${name}`;
  const count = locations.length > 0 ? countLabel(shown, locations, kind) : undefined;

  return (
    <SearchPaletteModal
      onClose={onClose}
      ariaLabel={title}
      overlayId="symbol-results"
      topOffsetClass="pt-[10vh]"
      placeholder={`Filter ${wording.many} of ${name}…`}
      query={filter}
      onQueryChange={setFilter}
      onKeyDown={handleKeyDown}
      listboxId={listId}
      activeDescendant={drawn.length > 0 ? locationRowId(listId, selectedIndex) : undefined}
      // Typing changes the count. It is there from the start, so the change is heard.
      footerRight={count && <span role="status">{count}</span>}
    >
      {/* About the search: what it could not reach. The line below the list is about drawing. */}
      {note && (
        <p
          data-testid="incomplete-note"
          className="px-4 pt-1 pb-2 text-[10px] text-foreground-muted"
        >
          {note}
        </p>
      )}
      {locations.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-foreground-muted" role="status">
          {wording.none} of &ldquo;<span className="text-foreground">{name}</span>&rdquo; found.
        </div>
      ) : shown.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-foreground-muted">
          Nothing matches &ldquo;<span className="text-foreground">{filter}</span>&rdquo;
        </div>
      ) : (
        <>
          <LocationList
            label={title}
            id={listId}
            locations={drawn}
            rootPath={rootPath}
            selectedIndex={selectedIndex}
            onOpen={open}
          />
          {shown.length > drawn.length && (
            <p className="px-4 pt-3 pb-1 text-[10px] text-foreground-muted">
              and {shown.length - drawn.length} more found. Type to narrow the list.
            </p>
          )}
        </>
      )}
    </SearchPaletteModal>
  );
}

/**
 * The result list of Find Usages, and of Go to Declaration when there is more
 * than one candidate. An empty answer is shown as a sentence, not as nothing.
 */
export function SymbolResultsModal(props: SymbolResultsModalProps) {
  // Each answer gets a dialog of its own: what was typed and chosen for one
  // name does not carry over to the next, also when one replaces the other.
  const [answer, setAnswer] = useState({ results: props.results, number: 0 });
  if (answer.results !== props.results) {
    setAnswer({ results: props.results, number: answer.number + 1 });
  }
  return props.results ? (
    <ResultsDialog key={answer.number} {...props} results={props.results} />
  ) : null;
}
