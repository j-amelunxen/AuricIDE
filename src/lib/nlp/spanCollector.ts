/**
 * Shared span type and overlap-aware collector for the NLP highlighting pipeline.
 * Used by both the regex layer (highlighter.ts) and the wink-nlp layer (winkAnalyzer.ts).
 */

export interface HighlightSpan {
  from: number;
  to: number;
  type: 'entity' | 'keyword' | 'prompt-directive' | 'prompt-context' | 'prompt-constraint';
}

export class SpanCollector {
  readonly spans: HighlightSpan[] = [];

  add(from: number, to: number, type: HighlightSpan['type']): boolean {
    if (from < 0 || from >= to) return false;
    for (let i = 0; i < this.spans.length; i++) {
      const existing = this.spans[i];
      if (from < existing.to && to > existing.from) return false;
    }
    this.spans.push({ from, to, type });
    return true;
  }

  sorted(): HighlightSpan[] {
    return [...this.spans].sort((a, b) => a.from - b.from);
  }
}
