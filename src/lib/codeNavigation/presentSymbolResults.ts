import type { CodeIndexStatus, CodeLocation, SymbolResults } from './types';

/**
 * One declaration is a jump. Everything else is a list to read: several
 * declarations to choose from, usages, and an empty answer, which says that
 * nothing was found.
 */
export function presentSymbolResults(
  results: SymbolResults,
  ways: {
    openLocation: (location: CodeLocation) => void;
    showList: (results: SymbolResults) => void;
  }
): void {
  if (results.kind === 'declarations' && results.locations.length === 1) {
    ways.openLocation(results.locations[0]);
  } else {
    ways.showList(results);
  }
}

/**
 * The one line beside a list or a map that can miss places: its answer came in
 * during the project scan, the search by name stopped at its file limit, or
 * both. Empty when neither holds. The scan is named by when the answer was
 * made, so the line stays true after the scan has ended.
 */
export function incompleteNote(answer: { whileIndexing?: boolean; truncated?: boolean }): string {
  const why = [
    answer.whileIndexing ? 'made while the project was being indexed' : '',
    answer.truncated ? 'the search by name stopped at its file limit' : '',
  ]
    .filter(Boolean)
    .join(', and ');
  return why ? `${why[0].toUpperCase()}${why.slice(1)}. It may be incomplete.` : '';
}

/**
 * Usages, mentions and the declarations in other files come from the project
 * index. While it is still being built they can miss files, and the list has
 * to say so, an empty one above all. `status` is the scan as it stands when
 * the answer arrives, or null without a project.
 */
export function duringScan(results: SymbolResults, status: CodeIndexStatus | null): SymbolResults {
  return status?.state === 'scanning' ? { ...results, whileIndexing: true } : results;
}
