import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from '@codemirror/view';
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import type { Range } from '@codemirror/state';
import type { NerEntity, ClassifyResult } from './deepAnalysisWorker';
import { DeepWorkerClient } from './deepWorkerClient';

// ── One calm treatment for every NER group ──
// The model is a whisper, not a rainbow: PER/ORG/LOC/MISC all share a single
// quiet class. The specific group still surfaces in the hover title. Colouring
// four entity kinds four ways competed with the heuristic layer for attention.
const NER_CLASS = 'cm-semantic-deep-entity';
const VALID_NER_GROUPS = new Set(['PER', 'ORG', 'LOC', 'MISC']);

const INTENT_CLASS_MAP: Record<string, string> = {
  instruction: 'cm-intent-instruction',
  explanation: 'cm-intent-explanation',
  warning: 'cm-intent-warning',
  question: 'cm-intent-question',
  context: 'cm-intent-context',
};

// Thresholds raised: an unreliable model must not guess *loudly*. Fewer, more
// confident hints beat a wall of maybes.
const MIN_NER_CONFIDENCE = 0.7;
const MIN_INTENT_CONFIDENCE = 0.6;
const DEBOUNCE_MS = 300;
const INTENT_LABELS = ['instruction', 'explanation', 'warning', 'question', 'context'];

export const setDeepNerDecorations = StateEffect.define<DecorationSet>();
const setDeepIntentDecorations = StateEffect.define<DecorationSet>();

// ── State Fields: NER and intent are kept SEPARATE ──
// Previously both shared one field whose update did `result = e.value` for
// either effect, so an intent dispatch wiped the NER decorations (and vice
// versa) — the two could never render together. Two fields, each its own
// decoration provider, lets both survive.
export const deepNerField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    let result = decos.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setDeepNerDecorations)) result = e.value;
    }
    return result;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export const deepIntentField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    let result = decos.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setDeepIntentDecorations)) result = e.value;
    }
    return result;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ── Decoration builders (exported for testing) ──

/**
 * Build mark decorations from NER entities.
 * @param entities NER results from the worker
 * @param offset Character offset of the analyzed text within the document
 */
function appendNerRanges(entities: NerEntity[], offset: number, ranges: Range<Decoration>[]): void {
  for (const entity of entities) {
    if (entity.score < MIN_NER_CONFIDENCE) continue;

    if (!VALID_NER_GROUPS.has(entity.entity_group)) continue;

    const from = offset + entity.start;
    const to = offset + entity.end;

    if (from >= to) continue;

    ranges.push(
      Decoration.mark({
        class: NER_CLASS,
        attributes: {
          title: `${entity.entity_group}: ${entity.word} (${(entity.score * 100).toFixed(0)}%)`,
        },
      }).range(from, to)
    );
  }
}

export function buildNerDecorations(entities: NerEntity[], offset: number): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  appendNerRanges(entities, offset, ranges);
  ranges.sort((a, b) => a.from - b.from);
  return Decoration.set(ranges, true);
}

/**
 * Build a line decoration for paragraph intent classification.
 * @param result Classification result from the worker
 * @param lineFrom Start position of the line in the document
 */
export function buildIntentDecorations(result: ClassifyResult, lineFrom: number): DecorationSet {
  if (!result.labels.length || !result.scores.length) return Decoration.none;

  const topScore = result.scores[0];
  const topLabel = result.labels[0];

  if (topScore < MIN_INTENT_CONFIDENCE) return Decoration.none;

  const cls = INTENT_CLASS_MAP[topLabel];
  if (!cls) return Decoration.none;

  return Decoration.set([Decoration.line({ class: cls }).range(lineFrom)]);
}

/**
 * Choose the paragraph whose intent is worth classifying: the first line of
 * real prose. Markdown headings are titles, not intents — classifying
 * "# Project Kickoff" asks the model a meaningless question.
 */
export function pickIntentParagraph(text: string): { text: string; offset: number } | null {
  let offset = 0;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length > 10 && !trimmed.startsWith('#')) {
      return { text: line, offset };
    }
    offset += line.length + 1;
  }
  return null;
}

// ── View Plugin: triggers async analysis ──

let sharedClient: DeepWorkerClient | null = null;
let sharedClientRefs = 0;

function acquireSharedClient(): DeepWorkerClient | null {
  if (sharedClient) {
    sharedClientRefs += 1;
    return sharedClient;
  }
  try {
    const worker = new Worker(new URL('./deepAnalysisWorker.ts', import.meta.url), {
      type: 'module',
    });
    sharedClient = new DeepWorkerClient(worker);
    sharedClientRefs = 1;
    return sharedClient;
  } catch {
    // Worker may fail to load in non-browser environments
    return null;
  }
}

function releaseSharedClient(): void {
  sharedClientRefs = Math.max(0, sharedClientRefs - 1);
  if (sharedClientRefs === 0 && sharedClient) {
    sharedClient.dispose();
    sharedClient = null;
  }
}

export class DeepAnalysisPlugin {
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private analyzing = false;
  private dirty = false;
  private ownsSharedClient: boolean;

  constructor(
    private view: EditorView,
    private client?: DeepWorkerClient | null
  ) {
    if (client === undefined) {
      this.client = acquireSharedClient();
      this.ownsSharedClient = this.client !== null;
    } else {
      this.ownsSharedClient = false;
    }
    // Preload the models while the user is still reading — the first analysis
    // should not also pay the download/compile cost (response, not latency).
    this.client?.warmup();
    this.scheduleAnalysis();
  }

  update(update: ViewUpdate) {
    if (update.docChanged) {
      this.scheduleAnalysis();
    }
  }

  private scheduleAnalysis() {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.analyzeAsync();
    }, DEBOUNCE_MS);
  }

  private async analyzeAsync(): Promise<void> {
    if (!this.client) return;
    if (this.analyzing) {
      // A run is already awaiting the model; remember to go again with the
      // fresh document instead of silently dropping this analysis.
      this.dirty = true;
      return;
    }
    this.analyzing = true;

    try {
      const analyzedDoc = this.view.state.doc;
      const allNerEntities: Array<{ entity: NerEntity; offset: number }> = [];
      let intentDecoration: DecorationSet | null = null;

      for (const { from, to } of this.view.visibleRanges) {
        const text = analyzedDoc.sliceString(from, to);
        if (!text.trim()) continue;

        try {
          const entities = await this.client.runNER(text);
          // The model may answer seconds later; offsets from an outdated
          // document must not be dispatched into the current one.
          if (this.view.state.doc !== analyzedDoc) return;
          for (const entity of entities) {
            allNerEntities.push({ entity, offset: from });
          }
        } catch {
          // Model unavailable (offline, download failed) — stay quiet.
        }

        if (!intentDecoration) {
          const paragraph = pickIntentParagraph(text);
          if (paragraph) {
            try {
              const result = await this.client.runClassify(paragraph.text, INTENT_LABELS);
              if (this.view.state.doc !== analyzedDoc) return;
              const lineFrom = analyzedDoc.lineAt(from + paragraph.offset).from;
              const decos = buildIntentDecorations(result, lineFrom);
              if (decos.size > 0) intentDecoration = decos;
            } catch {
              // Model unavailable — stay quiet.
            }
          }
        }
      }

      if (this.view.state.doc !== analyzedDoc) return;
      if (allNerEntities.length > 0) {
        const ranges: Range<Decoration>[] = [];
        for (const { entity, offset } of allNerEntities) {
          appendNerRanges([entity], offset, ranges);
        }
        ranges.sort((a, b) => a.from - b.from);
        this.view.dispatch({
          effects: setDeepNerDecorations.of(Decoration.set(ranges, true)),
        });
      }
      if (intentDecoration) {
        this.view.dispatch({
          effects: setDeepIntentDecorations.of(intentDecoration),
        });
      }
    } finally {
      this.analyzing = false;
      if (this.dirty) {
        this.dirty = false;
        this.scheduleAnalysis();
      }
    }
  }

  destroy() {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    if (this.ownsSharedClient) {
      releaseSharedClient();
    } else {
      this.client?.dispose();
    }
    this.client = null;
  }
}

const deepAnalysisPlugin = ViewPlugin.fromClass(DeepAnalysisPlugin);

// CodeMirror's ViewPlugin type permits a nullable internal extension while the
// public Extension union does not. The runtime value is a valid extension.
export const deepHighlightExtension: Extension = [
  deepNerField,
  deepIntentField,
  deepAnalysisPlugin as unknown as Extension,
];
