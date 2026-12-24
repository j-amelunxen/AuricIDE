import { Decoration, EditorView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view';
import { StateEffect, StateField, type ChangeDesc } from '@codemirror/state';
import { extractMermaidBlocks } from './mermaidBlocks';
import { openBlocksInput, renderedBlockDecoration, renderedBlocks } from './renderedBlockWidget';
import { MIN_SCALE, MAX_SCALE } from '@/lib/mermaid/panZoom';
const DEBOUNCE_MS = 300;

interface RenderedDiagram {
  from: number;
  to: number;
  widget: MermaidWidget;
}

const setRenderedDiagrams = StateEffect.define<RenderedDiagram[]>();

function replacesAll(changes: ChangeDesc, { from, to }: RenderedDiagram): boolean {
  let all = false;
  changes.iterChangedRanges((changedFrom, changedTo) => {
    if (changedFrom <= from && changedTo >= to) all = true;
  });
  return all;
}

const renderedDiagramsField = StateField.define<RenderedDiagram[]>({
  create() {
    return [];
  },
  update(diagrams, tr) {
    for (const e of tr.effects) {
      if (e.is(setRenderedDiagrams)) {
        return e.value;
      }
    }
    if (!tr.docChanged) return diagrams;
    return diagrams.flatMap((diagram) => {
      // One change over the whole fence replaced the source this was drawn
      // from: a tab switch, or a paste over everything. The drawing goes with it.
      if (replacesAll(tr.changes, diagram)) return [];
      return [
        {
          ...diagram,
          from: tr.changes.mapPos(diagram.from, 1),
          to: tr.changes.mapPos(diagram.to, -1),
        },
      ];
    });
  },
  provide: (f) =>
    EditorView.decorations.compute([f, openBlocksInput], (state) =>
      Decoration.set(
        state
          .field(f)
          .map((diagram) =>
            renderedBlockDecoration(state, diagram, diagram.widget, 'Edit diagram source')
          ),
        true
      )
    ),
});

let idCounter = 0;

const mermaidThemeConfig = {
  startOnLoad: false,
  theme: 'dark' as const,
  themeVariables: {
    darkMode: true,
    background: '#0c1219',
    primaryColor: '#137fec',
    primaryTextColor: '#e2e8f0',
    lineColor: '#2a3b4d',
    secondaryColor: '#151e29',
  },
};

// Lazy-load mermaid to avoid pulling 68MB into the initial bundle
let mermaidInstance: typeof import('mermaid').default | null = null;
async function getMermaid() {
  if (!mermaidInstance) {
    const mod = await import('mermaid');
    mermaidInstance = mod.default;
  }
  return mermaidInstance;
}

function addDiagramViewport(container: HTMLElement, svg: string): void {
  const viewport = document.createElement('div');
  viewport.className = 'cm-mermaid-viewport';
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', 'Mermaid diagram');
  viewport.tabIndex = 0;
  viewport.innerHTML = svg;
  const diagram = viewport.querySelector('svg');
  if (!diagram) {
    container.append(viewport);
    return;
  }

  const originalWidth = diagram.style.width;
  const originalHeight = diagram.style.height;
  let scale = 1;
  let fitSize: DOMRect | undefined;
  const zoom = (factor: number) => {
    fitSize ??= diagram.getBoundingClientRect();
    const width = fitSize.width;
    const height = fitSize.height;
    if (!width || !height) return;

    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
    viewport.setAttribute('data-zoomed', '');
    diagram.style.width = `${width * scale}px`;
    diagram.style.height = `${height * scale}px`;
  };
  const reset = () => {
    scale = 1;
    fitSize = undefined;
    viewport.removeAttribute('data-zoomed');
    diagram.style.width = originalWidth;
    diagram.style.height = originalHeight;
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
  };
  const toolbar = document.createElement('div');
  toolbar.className = 'cm-mermaid-zoom';
  toolbar.setAttribute('role', 'group');
  toolbar.setAttribute('aria-label', 'Zoom');
  const actions = [
    { label: 'Zoom in', text: '+', run: () => zoom(1.25) },
    { label: 'Zoom out', text: '−', run: () => zoom(0.8) },
    { label: 'Reset zoom', text: 'Fit', run: reset },
  ];
  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'flowchart-expand-btn';
    button.textContent = action.text;
    button.setAttribute('aria-label', action.label);
    button.addEventListener('click', action.run);
    toolbar.append(button);
  }
  container.append(toolbar, viewport);
}

export class MermaidWidget extends WidgetType {
  constructor(
    readonly svg: string | null,
    readonly error: string | null
  ) {
    super();
  }

  toDOM(): HTMLElement {
    const container = document.createElement('div');
    container.classList.add('cm-mermaid-widget');

    if (this.svg) {
      addDiagramViewport(container, this.svg);
    } else if (this.error) {
      const errorEl = document.createElement('div');
      errorEl.className = 'cm-mermaid-error';
      errorEl.textContent = this.error;
      container.appendChild(errorEl);
    } else {
      const loadingEl = document.createElement('div');
      loadingEl.className = 'cm-mermaid-loading';
      loadingEl.textContent = 'Rendering diagram\u2026';
      container.appendChild(loadingEl);
    }

    return container;
  }

  eq(other: MermaidWidget): boolean {
    return this.svg === other.svg && this.error === other.error;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

interface CacheEntry {
  svg: string | null;
  error: string | null;
}

const MAX_MERMAID_CACHE_ENTRIES = 64;

class MermaidWidgetPlugin {
  private cache = new Map<string, CacheEntry>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private rendering = false;
  private pendingRender = false;
  private destroyed = false;
  private hasDecorations = false;

  constructor(private view: EditorView) {
    this.scheduleRender();
  }

  update(update: ViewUpdate) {
    if (update.docChanged) {
      this.scheduleRender();
    }
  }

  private scheduleRender() {
    if (this.destroyed) return;
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.renderBlocks();
    }, DEBOUNCE_MS);
  }

  private getCached(code: string): CacheEntry | undefined {
    const entry = this.cache.get(code);
    if (!entry) return undefined;
    // Refresh LRU order
    this.cache.delete(code);
    this.cache.set(code, entry);
    return entry;
  }

  private setCached(code: string, entry: CacheEntry): void {
    if (this.cache.has(code)) {
      this.cache.delete(code);
    } else if (this.cache.size >= MAX_MERMAID_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(code, entry);
  }

  private docHasMermaidFence(): boolean {
    const cursor = this.view.state.doc.iterLines();
    while (!cursor.next().done) {
      if (cursor.value.includes('mermaid')) return true;
    }
    return false;
  }

  private async renderBlocks() {
    if (this.destroyed) return;
    if (this.rendering) {
      this.pendingRender = true;
      return;
    }
    this.rendering = true;

    try {
      if (!this.docHasMermaidFence()) {
        if (this.hasDecorations) {
          this.hasDecorations = false;
          this.view.dispatch({
            effects: setRenderedDiagrams.of([]),
          });
        }
        return;
      }

      const snapshotDoc = this.view.state.doc;
      const doc = snapshotDoc.toString();
      const blocks = extractMermaidBlocks(doc);

      if (blocks.length === 0) {
        if (this.hasDecorations) {
          this.hasDecorations = false;
          this.view.dispatch({
            effects: setRenderedDiagrams.of([]),
          });
        }
        return;
      }

      let needsUpdate = false;

      const diagrams: RenderedDiagram[] = [];

      for (const block of blocks) {
        const code = block.code.trim();
        if (!code) continue;

        // Every diagram type, flowcharts included, is drawn by mermaid itself so the
        // layout matches mermaid.live; the React Flow canvas is no longer routed here.
        let cached = this.getCached(code);
        if (!cached) {
          needsUpdate = true;
          try {
            const mermaid = await getMermaid();
            mermaid.initialize(mermaidThemeConfig);
            const id = `cm-mermaid-${idCounter++}`;
            const result = await mermaid.render(id, code);
            cached = { svg: result.svg, error: null };
            this.setCached(code, cached);
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to render diagram';
            cached = { svg: null, error: message };
            this.setCached(code, cached);
          }
          if (this.destroyed) return;
        }

        if (this.view.state.doc !== snapshotDoc) {
          this.pendingRender = true;
          return;
        }

        diagrams.push({
          from: block.from,
          to: block.to,
          widget: new MermaidWidget(cached.svg, cached.error),
        });
      }

      if (this.destroyed) return;
      if (this.view.state.doc !== snapshotDoc) {
        this.pendingRender = true;
        return;
      }

      if (needsUpdate || diagrams.length > 0) {
        this.hasDecorations = diagrams.length > 0;
        this.view.dispatch({
          effects: setRenderedDiagrams.of(diagrams),
        });
      }
    } finally {
      this.rendering = false;
      if (this.pendingRender && !this.destroyed) {
        this.pendingRender = false;
        this.scheduleRender();
      }
    }
  }

  destroy() {
    this.destroyed = true;
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.cache.clear();
  }
}

const mermaidWidgetPlugin = ViewPlugin.fromClass(MermaidWidgetPlugin);

export const mermaidWidgetExtension = [renderedBlocks, renderedDiagramsField, mermaidWidgetPlugin];
