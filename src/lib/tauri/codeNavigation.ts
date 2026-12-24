import type {
  AtlasView,
  CodeIndexStatus,
  CodeLocation,
  CodeOccurrences,
  CodeUsages,
} from '@/lib/codeNavigation/types';
import { invoke } from './invoke';
import { subscribeToTauriEvent } from './subscribe';

/** The scan of a project started, moved on or finished. Carries a `CodeIndexStatus`. */
export const CODE_INDEX_STATUS_EVENT = 'code-index-status';

/**
 * Without a backend the feature is off: every question is answered with
 * "nothing found". Browser mode is the expected case and stays quiet; a
 * backend that is there and fails is named in the console.
 */
function nothingFound<T>(command: string, nothing: T) {
  return (error: unknown): T => {
    if ('__TAURI_INTERNALS__' in globalThis) console.error(`${command} failed`, error);
    return nothing;
  };
}

let languages: Promise<string[]> | null = null;

/**
 * The file extensions that can be navigated, lower-case and without the dot.
 * Asked once; a failed attempt is not kept, so the next caller asks again.
 */
export function codeLanguages(): Promise<string[]> {
  languages ??= invoke<string[]>('code_languages').catch((error: unknown) => {
    languages = null;
    return nothingFound<string[]>('code_languages', [])(error);
  });
  return languages;
}

function outsideText(occurrences: CodeOccurrences, length: number) {
  const ranges = occurrences.declaration
    ? [...occurrences.ranges, occurrences.declaration]
    : occurrences.ranges;
  return ranges.find(({ from, to }) => from < 0 || from >= to || to > length);
}

/** The places in `text` that mean the same variable as the name at `offset`. */
export async function codeOccurrences(
  path: string,
  text: string,
  offset: number
): Promise<CodeOccurrences | null> {
  const occurrences = await invoke<CodeOccurrences | null>('code_occurrences', {
    path,
    text,
    offset,
  }).catch(nothingFound('code_occurrences', null));
  if (!occurrences) return null;

  // The marks are drawn into the text that was sent, so a range beyond it cannot be drawn.
  const wrong = outsideText(occurrences, text.length);
  if (wrong) {
    console.error(
      `code_occurrences answered range ${wrong.from}-${wrong.to} for a text of ${text.length} units`
    );
    return null;
  }
  return occurrences;
}

/** Where the name at `offset` is declared. Several answers are candidates to choose from. */
export function codeDeclarations(
  projectRoot: string | null,
  path: string,
  text: string,
  offset: number
): Promise<CodeLocation[]> {
  return invoke<CodeLocation[]>('code_declarations', { projectRoot, path, text, offset }).catch(
    nothingFound<CodeLocation[]>('code_declarations', [])
  );
}

/**
 * Where the name at `offset` is used, without its declaration, and whether the
 * search by name was cut at its file limit.
 */
export function codeUsages(
  projectRoot: string | null,
  path: string,
  text: string,
  offset: number
): Promise<CodeUsages> {
  return invoke<CodeUsages>('code_usages', { projectRoot, path, text, offset }).catch(
    nothingFound<CodeUsages>('code_usages', { locations: [] })
  );
}

/**
 * The map of the name at `offset`: its declaration, the files that use it and
 * the documents that mention it. Null when there is no name at that place.
 */
export function codeAtlas(
  projectRoot: string | null,
  path: string,
  text: string,
  offset: number
): Promise<AtlasView | null> {
  return invoke<AtlasView | null>('code_atlas', { projectRoot, path, text, offset }).catch(
    nothingFound('code_atlas', null)
  );
}

/** Starts the background scan of a project. Asking again for the same project changes nothing. */
export function codeIndexOpen(projectRoot: string): Promise<void> {
  return invoke<void>('code_index_open', { projectRoot }).catch(
    nothingFound('code_index_open', undefined)
  );
}

/** How far the scan of a project is, or null without a backend. */
export function codeIndexStatus(projectRoot: string): Promise<CodeIndexStatus | null> {
  return invoke<CodeIndexStatus | null>('code_index_status', { projectRoot }).catch(
    nothingFound('code_index_status', null)
  );
}

/** Every change of a scan, for whichever project it belongs to. */
export function onCodeIndexStatus(callback: (status: CodeIndexStatus) => void): () => void {
  return subscribeToTauriEvent(
    CODE_INDEX_STATUS_EVENT,
    callback,
    '[Browser mode] Code index listener not available'
  );
}
