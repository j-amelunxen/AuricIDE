import { Facet, type Extension } from '@codemirror/state';
import { gutter, GutterMarker } from '@codemirror/view';
import { graphColorHex } from '@/lib/git/graphColors';
import type { BlameHunk } from '@/lib/tauri/git';

type BlameAnnotation = {
  kind: 'start' | 'bar';
  text: string;
  title: string;
  color: string;
  hunk: BlameHunk;
};

function blameLabel(hunk: BlameHunk): string {
  const date = hunk.timestamp.slice(0, 10);
  return [date, hunk.author].filter(Boolean).join(' ');
}

function blameTitle(hunk: BlameHunk): string {
  return [hunk.summary, hunk.author, hunk.timestamp, hunk.oid].filter(Boolean).join('\n');
}

export function hunkContainingLine(hunks: BlameHunk[], lineNumber: number): BlameHunk | null {
  return (
    hunks.find(
      (hunk) => lineNumber >= hunk.startLine && lineNumber < hunk.startLine + hunk.lineCount
    ) ?? null
  );
}

export function blameAnnotationForLine(
  hunks: BlameHunk[],
  lineNumber: number
): BlameAnnotation | null {
  const hunk = hunkContainingLine(hunks, lineNumber);
  if (!hunk) return null;
  const start = lineNumber === hunk.startLine;
  return {
    kind: start ? 'start' : 'bar',
    text: start ? blameLabel(hunk) : '',
    title: blameTitle(hunk),
    color: graphColorHex(Number.parseInt(hunk.oid.slice(0, 8), 16) >>> 0),
    hunk,
  };
}

class BlameMarker extends GutterMarker {
  constructor(
    readonly annotation: BlameAnnotation,
    readonly onClick?: (hunk: BlameHunk) => void
  ) {
    super();
  }

  eq(other: BlameMarker): boolean {
    const annotation = this.annotation;
    return (
      annotation.kind === other.annotation.kind &&
      annotation.title === other.annotation.title &&
      annotation.hunk.sourcePath === other.annotation.hunk.sourcePath &&
      this.onClick === other.onClick
    );
  }

  toDOM(): HTMLElement {
    const { text, title, color, hunk } = this.annotation;
    const el = document.createElement('div');
    el.textContent = text;
    el.title = title;
    el.className =
      'cm-blame-marker ml-1 h-full max-w-40 truncate border-l-2 border-solid px-1 text-[10px] text-foreground-muted';
    el.style.borderLeftColor = color;
    if (this.onClick) {
      el.classList.add('cursor-pointer', 'hover:bg-primary/10', 'hover:text-foreground');
      el.onclick = () => this.onClick?.(hunk);
    }
    return el;
  }
}

export const blameHunks = Facet.define<BlameHunk[], BlameHunk[]>({
  combine: (values) => values.flat(),
});

export function createBlameGutter(
  hunks: BlameHunk[],
  onHunkClick?: (hunk: BlameHunk) => void
): Extension[] {
  return [
    blameHunks.of(hunks),
    gutter({
      class: 'cm-blame-gutter',
      lineMarker(view, line) {
        const all = view.state.facet(blameHunks);
        const lineNumber = view.state.doc.lineAt(line.from).number;
        const annotation = blameAnnotationForLine(all, lineNumber);
        return annotation ? new BlameMarker(annotation, onHunkClick) : null;
      },
    }),
  ];
}
