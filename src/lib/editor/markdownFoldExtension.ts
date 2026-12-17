import { type EditorState, type Extension, type Text } from '@codemirror/state';
import { foldGutter, foldKeymap, foldService } from '@codemirror/language';
import { keymap } from '@codemirror/view';
import {
  extractHeadings,
  matchHeadingLine,
  type HeadingRange,
} from '../markdown/markdownHeadingParser';

interface CachedDocHeadings {
  headings: HeadingRange[];
  indexByFrom: Map<number, number>;
}

const docHeadingsCache = new WeakMap<Text, CachedDocHeadings>();

function getDocHeadings(doc: Text): CachedDocHeadings {
  let cached = docHeadingsCache.get(doc);
  if (!cached) {
    const headings = extractHeadings(doc.toString());
    const indexByFrom = new Map<number, number>();
    for (let i = 0; i < headings.length; i++) {
      indexByFrom.set(headings[i].from, i);
    }
    cached = { headings, indexByFrom };
    docHeadingsCache.set(doc, cached);
  }
  return cached;
}

/**
 * Compute the fold range for a heading line.
 * A heading at level N folds from end-of-heading-line to just before
 * the next heading at level <= N (or EOF).
 */
export function getMarkdownFoldRange(
  state: EditorState,
  lineFrom: number,
  lineTo: number
): { from: number; to: number } | null {
  const line = state.doc.lineAt(lineFrom);
  const match = matchHeadingLine(line.text);
  if (!match) return null;

  const level = match.level;
  const { headings, indexByFrom } = getDocHeadings(state.doc);

  const idx = indexByFrom.get(lineFrom);
  if (idx === undefined) return null;

  // Find the next heading at level <= this level (fold boundary)
  let foldEnd = state.doc.length;
  for (let j = idx + 1; j < headings.length; j++) {
    if (headings[j].level <= level) {
      foldEnd = headings[j].from - 1;
      break;
    }
  }

  const foldFrom = lineTo;

  if (foldFrom >= foldEnd) return null;

  return { from: foldFrom, to: foldEnd };
}

const markdownFoldService = foldService.of((state, lineFrom, lineTo) => {
  return getMarkdownFoldRange(state, lineFrom, lineTo);
});

export const markdownFoldExtension: Extension[] = [
  markdownFoldService,
  foldGutter({ openText: '\u25BE', closedText: '\u25B8' }),
  keymap.of(foldKeymap),
];
