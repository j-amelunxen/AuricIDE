import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockEditorState = vi.hoisted(() => ({
  onUpdate: undefined as ((update: unknown) => void) | undefined,
  addToHistory: { of: (value: unknown) => ({ type: 'addToHistory', value }) },
  dispatched: [] as Array<{ annotations?: unknown }>,
  domHandlers: {} as Record<string, (event: FocusEvent) => boolean>,
  keys: [] as Array<{ key: string; run: () => boolean }>,
}));
import { MarkdownEditor } from './MarkdownEditor';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/editor/auricTheme', () => ({
  auricTheme: [],
  auricHighlightStyle: [],
}));

vi.mock('@/lib/editor/nlpHighlightExtension', () => ({
  nlpHighlightExtension: [],
}));

vi.mock('@/lib/nlp/deepHighlightExtension', () => ({
  deepHighlightExtension: [],
}));

vi.mock('@/lib/editor/mermaidWidgetExtension', () => ({
  mermaidWidgetExtension: [],
}));

vi.mock('@/lib/editor/markdownTableWidgetExtension', () => ({
  markdownTableWidgetExtension: [],
}));

vi.mock('@/lib/editor/markdownLinkExtension', () => ({
  markdownLinkExtension: [],
  openMarkdownLink: () => false,
  openMarkdownPathFacet: { of: () => [] },
}));

vi.mock('@/lib/store/devSubscriptionMonitor', () => ({
  createDevSubscriptionMonitor: () => ({ record: () => {}, destroy: () => {} }),
}));

vi.mock('@/lib/editor/wikiLinkExtension', () => ({
  wikiLinkExtension: [],
}));

vi.mock('@/lib/editor/wikiLinkBrokenExtension', () => ({
  brokenLinksSetFacet: { of: () => [] },
  wikiLinkBrokenExtension: [],
}));

vi.mock('@/lib/editor/wikiLinkCompletionExtension', () => ({
  wikiLinkCompletion: () => null,
  headingProviderFacet: { of: () => [] },
}));

vi.mock('@/lib/editor/renameHeadingExtension', () => ({
  renameHeadingExtension: [],
  renameHeadingCallbackFacet: { of: () => [] },
}));

vi.mock('@/lib/refactoring/renameHeading', () => ({
  computeHeadingRenameChanges: () => [],
}));

vi.mock('@/lib/refactoring/applyRenameChanges', () => ({
  applyChangesToContent: (c: string) => c,
}));

vi.mock('@/app/components/refactoring/RenameHeadingDialog', () => ({
  RenameHeadingDialog: () => null,
}));

vi.mock('@/lib/refactoring/extractSection', () => ({
  computeSectionExtraction: () => null,
}));

vi.mock('@/lib/refactoring/applyExtractSection', () => ({
  applyExtractSection: async () => '',
}));

vi.mock('@/lib/editor/findReferencesExtension', () => ({
  findReferencesKeymap: [],
  showReferencesFacet: { of: () => [] },
}));

vi.mock('@/lib/refactoring/findReferences', () => ({
  findAllReferences: () => [],
}));

vi.mock('@/app/components/refactoring/ExtractSectionDialog', () => ({
  ExtractSectionDialog: () => null,
}));

vi.mock('@/lib/editor/wikiLinkHoverExtension', () => ({
  wikiLinkHoverExtension: [],
  previewFetcherFacet: { of: () => [] },
  navigateCallbackFacet: { of: () => [] },
}));

vi.mock('@/lib/editor/markdownFoldExtension', () => ({
  markdownFoldExtension: [],
}));

vi.mock('@/lib/editor/slashCommandSource', () => ({
  slashCommandSource: () => null,
  slashCommandsFacet: { of: () => [] },
  slashCommandRenderOption: { position: 50, render: () => null },
  mergeSlashCommands: (defaults: unknown[]) => defaults,
  slashCommands: [],
}));

vi.mock('@/lib/editor/markdownCompletionSource', () => ({
  codeFenceLanguageSource: () => null,
  headingLevelSource: () => null,
  linkTargetSource: () => null,
  imageTargetSource: () => null,
}));

vi.mock('@codemirror/autocomplete', () => ({
  autocompletion: () => [],
  completionKeymap: [],
}));

vi.mock('@codemirror/lint', () => ({
  linter: () => [],
  lintGutter: () => [],
  lintKeymap: [],
}));

vi.mock('@/lib/editor/markdownLintExtension', () => ({
  markdownLintExtension: [],
  lintConfigFacet: { of: () => [] },
  headingIndexForLintFacet: { of: () => [] },
}));

vi.mock('@/lib/editor/jsonLintExtension', () => ({
  jsonLintExtension: [],
}));

vi.mock('@/lib/editor/xmlLintExtension', () => ({
  xmlLintExtension: [],
}));

vi.mock('@/lib/editor/yamlLintExtension', () => ({
  yamlLintExtension: [],
}));

const mockGetGitDiff = vi.hoisted(() => vi.fn().mockResolvedValue(''));
const mockGetGitDiffCommit = vi.hoisted(() => vi.fn().mockResolvedValue('revision patch'));
const mockGitBlame = vi.hoisted(() => vi.fn().mockResolvedValue([]));
vi.mock('@/lib/tauri/git', () => ({
  getGitDiff: mockGetGitDiff,
  getGitDiffCommit: mockGetGitDiffCommit,
  gitBlame: mockGitBlame,
}));

vi.mock('@/lib/git/parseDiff', () => ({
  parseDiff: (raw: string) =>
    raw ? [{ type: 'added' as const, content: raw, oldLineNo: null, newLineNo: 1 }] : [],
}));

const mockGitGutterReconfigure = vi.hoisted(() => vi.fn());
vi.mock('@/lib/editor/gitGutterExtension', () => ({
  createGitGutter: (changes: unknown[]) => {
    mockGitGutterReconfigure(changes);
    return ['git-gutter-ext', changes];
  },
  diffToLineChanges: (lines: unknown[]) => lines.map((_l, i) => ({ line: i + 1, type: 'added' })),
}));

const mockBlameGutterReconfigure = vi.hoisted(() => vi.fn());
vi.mock('@/lib/editor/blameGutterExtension', () => ({
  createBlameGutter: (hunks: unknown[], onHunkClick: (hunk: unknown) => void) => {
    mockBlameGutterReconfigure(hunks, onHunkClick);
    return ['blame-gutter-ext', hunks];
  },
  hunkContainingLine: (hunks: unknown[], line: number) => (line === 1 ? (hunks[0] ?? null) : null),
}));

const ROOT_REPO = { path: '/proj', relativePath: '', name: 'proj', kind: 'root' as const };

const mockStoreState = vi.hoisted(() => ({
  repos: [] as { path: string; relativePath: string; name: string; kind: string }[],
  repoStates: {} as Record<string, { fileStatuses: { path: string; status: string }[] }>,
  openTabs: [] as { id: string; path: string; name: string; isDirty?: boolean }[],
  blameVisible: false,
  blameByPath: {} as Record<string, unknown[]>,
  loadBlame: vi.fn(async () => {}),
  toggleBlame: vi.fn(),
  setDiffTab: vi.fn(),
  openTab: vi.fn(),
  showToast: vi.fn(),
  overlayStack: { layers: [] },
  pushOverlay: vi.fn(),
  removeOverlay: vi.fn(),
}));

vi.mock('@/lib/store', () => {
  const snapshot = () => ({
    allFilePaths: [],
    linkIndex: new Map(),
    getBrokenLinkTargets: () => new Set(),
    customSlashCommands: [],
    lintConfig: { enabled: true, disabledRules: new Set() },
    enableDeepNlp: false,
    setDiagnostics: () => {},
    repos: mockStoreState.repos,
    repoStates: mockStoreState.repoStates,
    openTabs: mockStoreState.openTabs,
    blameVisible: mockStoreState.blameVisible,
    blameByPath: mockStoreState.blameByPath,
    loadBlame: mockStoreState.loadBlame,
    toggleBlame: mockStoreState.toggleBlame,
    setDiffTab: mockStoreState.setDiffTab,
    openTab: mockStoreState.openTab,
    showToast: mockStoreState.showToast,
    overlayStack: mockStoreState.overlayStack,
    pushOverlay: mockStoreState.pushOverlay,
    removeOverlay: mockStoreState.removeOverlay,
  });
  return {
    useStore: Object.assign(
      (selector?: (s: ReturnType<typeof snapshot>) => unknown) =>
        selector ? selector(snapshot()) : snapshot(),
      {
        getState: snapshot,
        subscribe: () => () => {},
      }
    ),
  };
});

vi.mock('@codemirror/view', () => {
  class MockEditorView {
    dom: HTMLDivElement;
    state = {
      doc: { toString: () => 'mock content', length: 12, lineAt: () => ({ number: 1 }) },
      selection: { main: { head: 0 } },
    };
    coordsAtPos = () => ({ left: 15, bottom: 20 });

    static updateListener = {
      of: (fn: (u: unknown) => void) => {
        mockEditorState.onUpdate = fn;
        return [];
      },
    };
    static lineWrapping = [];
    static domEventHandlers = (handlers: Record<string, (event: FocusEvent) => boolean>) => {
      mockEditorState.domHandlers = handlers;
      return [];
    };

    constructor(config: { parent?: HTMLElement; state?: { doc?: unknown } }) {
      this.dom = document.createElement('div');
      this.dom.setAttribute('data-testid', 'cm-editor');
      const doc = (config.state as { doc?: string })?.doc ?? '';
      this.dom.textContent = typeof doc === 'string' ? doc : '';
      config.parent?.appendChild(this.dom);
    }
    destroy() {}
    dispatch(tr?: {
      changes?: unknown;
      annotations?: { type: unknown; value: unknown } | Array<{ type: unknown; value: unknown }>;
    }) {
      if (tr) mockEditorState.dispatched.push(tr);
      if (tr?.changes !== undefined && mockEditorState.onUpdate) {
        const annotations = [tr.annotations ?? []].flat();
        mockEditorState.onUpdate({
          docChanged: true,
          selectionSet: false,
          transactions: [
            {
              docChanged: true,
              annotation: (type: unknown) => annotations.find((a) => a.type === type)?.value,
            },
          ],
          state: {
            doc: {
              toString: () => 'mock content',
              lineAt: (_pos: number) => ({ number: 1, from: 0 }),
            },
            selection: { main: { head: 0, empty: true, from: 0, to: 0 } },
          },
        });
      }
    }
  }

  return {
    EditorView: MockEditorView,
    Decoration: {
      mark: () => ({ range: () => ({}) }),
      set: () => ({}),
      widget: () => ({ range: () => ({}) }),
      none: {},
    },
    WidgetType: class {},
    ViewPlugin: { fromClass: () => ({}) },
    hoverTooltip: () => [],
    lineNumbers: () => [],
    keymap: {
      of: (bindings: Array<{ key: string; run: () => boolean }>) => {
        mockEditorState.keys.push(...bindings);
        return [];
      },
    },
  };
});

vi.mock('@codemirror/state', () => ({
  EditorState: {
    create: (config: { doc?: string }) => ({
      doc: config.doc ?? '',
    }),
  },
  Annotation: {
    define: () => {
      const type = { of: (value: unknown) => ({ type, value }) };
      return type;
    },
  },
  Transaction: { addToHistory: mockEditorState.addToHistory },
  Compartment: class {
    of() {
      return [];
    }
    reconfigure() {
      return [];
    }
  },
  Facet: {
    define: () => ({ of: () => [] }),
  },
  StateEffect: { appendConfig: { of: (value: unknown) => value } },
  Prec: { high: (value: unknown) => value },
}));

vi.mock('@codemirror/lang-markdown', () => ({
  markdown: () => [],
  markdownLanguage: {},
}));

vi.mock('@codemirror/language-data', () => ({
  languages: [],
}));

vi.mock('@codemirror/lang-javascript', () => ({ javascript: () => [] }));
vi.mock('@codemirror/lang-rust', () => ({ rust: () => [] }));
vi.mock('@codemirror/lang-html', () => ({ html: () => [] }));
vi.mock('@codemirror/lang-css', () => ({ css: () => [] }));
vi.mock('@codemirror/lang-json', () => ({ json: () => [] }));
vi.mock('@codemirror/lang-python', () => ({ python: () => [] }));

vi.mock('@codemirror/commands', () => ({
  defaultKeymap: [],
  history: () => [],
  historyKeymap: [],
}));

vi.mock('@codemirror/search', () => ({
  search: () => [],
  searchKeymap: [],
  highlightSelectionMatches: () => [],
}));

describe('MarkdownEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStoreState.repos = [];
    mockStoreState.repoStates = {};
    mockStoreState.openTabs = [];
    mockStoreState.blameVisible = false;
    mockStoreState.blameByPath = {};
    mockGetGitDiff.mockResolvedValue('');
    mockGitBlame.mockResolvedValue([]);
  });

  it('renders the editor container', () => {
    render(<MarkdownEditor content="# Hello" onChange={vi.fn()} />);
    expect(screen.getByTestId('markdown-editor')).toBeInTheDocument();
  });

  it('applies the correct background class on wrapper', () => {
    render(<MarkdownEditor content="# Hello" onChange={vi.fn()} />);
    // bg-editor-bg is on the outermost wrapper (grandparent due to split-view flex container)
    const editor = screen.getByTestId('markdown-editor');
    const wrapper = editor.closest('.bg-editor-bg');
    expect(wrapper).not.toBeNull();
  });

  it('mounts the CodeMirror editor', () => {
    render(<MarkdownEditor content="# Hello" onChange={vi.fn()} />);
    expect(screen.getByTestId('cm-editor')).toBeInTheDocument();
  });

  it('passes initial content to the editor', () => {
    render(<MarkdownEditor content="# Test Content" onChange={vi.fn()} />);
    expect(screen.getByTestId('cm-editor')).toHaveTextContent('# Test Content');
  });

  /** What CodeMirror reports after the user typed: a doc change with no sync annotation. */
  function simulateTyping() {
    mockEditorState.onUpdate?.({
      docChanged: true,
      selectionSet: false,
      transactions: [{ docChanged: true, annotation: () => undefined }],
      state: {
        doc: { toString: () => 'typed', lineAt: () => ({ number: 1, from: 0 }) },
        selection: { main: { head: 0, empty: true, from: 0, to: 0 } },
      },
    });
  }

  it('calls the latest onChange when the user types after a tab switch', () => {
    // Regression test: stale closure bug caused onChange from the first-opened file
    // to be used for all subsequent files. Typing in file B would write to file A.
    const fn1 = vi.fn();
    const fn2 = vi.fn();

    const { rerender } = render(<MarkdownEditor content="content A" onChange={fn1} />);
    fn1.mockClear();

    // Simulate switching to a new file: new onChange + new content
    rerender(<MarkdownEditor content="content B" onChange={fn2} />);
    simulateTyping();

    // fn2 must be called (latest handler), fn1 must NOT be called (stale)
    expect(fn2).toHaveBeenCalledWith('typed');
    expect(fn1).not.toHaveBeenCalled();
  });

  it('does not report a tab switch as an edit', () => {
    // Replacing the buffer with the newly opened file's content is not typing.
    // Reporting it would mark the tab dirty and autosave the file untouched —
    // which bumps its mtime and lights the explorer's modified glow on every open.
    const onChange = vi.fn();

    const { rerender } = render(<MarkdownEditor content="content A" onChange={onChange} />);
    rerender(<MarkdownEditor content="content B" onChange={onChange} />);

    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the tab switch out of the undo history', () => {
    // Undoable, the swap let Cmd+Z restore the previous file's text into this
    // one and autosave it (externalContentSync.test.ts covers the history itself).
    const { rerender } = render(<MarkdownEditor content="content A" onChange={vi.fn()} />);
    mockEditorState.dispatched.length = 0;
    rerender(<MarkdownEditor content="content B" onChange={vi.fn()} />);

    const swap = mockEditorState.dispatched.find((tr) => 'changes' in tr);
    expect([swap?.annotations].flat()).toContainEqual({ type: 'addToHistory', value: false });
  });

  describe('git gutter', () => {
    it('does not fetch a diff without a project root', async () => {
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />);
      await vi.waitFor(() => {
        expect(mockGitGutterReconfigure).toHaveBeenCalledWith([]);
      });
      expect(mockGetGitDiff).not.toHaveBeenCalled();
    });

    it('fetches the diff for the open file relative to the project root and applies it', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockGetGitDiff.mockResolvedValue('some diff');

      render(
        <MarkdownEditor content="# Hello" filePath="/proj/notes/note.md" onChange={vi.fn()} />
      );

      await vi.waitFor(() => {
        expect(mockGetGitDiff).toHaveBeenCalledWith('/proj', 'notes/note.md');
      });
      await vi.waitFor(() => {
        expect(mockGitGutterReconfigure).toHaveBeenCalledWith([{ line: 1, type: 'added' }]);
      });
    });

    it('clears the gutter when fetching the diff fails', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockGetGitDiff.mockRejectedValue(new Error('not a git repo'));

      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />);

      await vi.waitFor(() => {
        expect(mockGitGutterReconfigure).toHaveBeenCalledWith([]);
      });
    });

    it('does not refetch while the tab is dirty', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockStoreState.openTabs = [
        { id: '/proj/note.md', path: '/proj/note.md', name: 'note.md', isDirty: false },
      ];
      mockGetGitDiff.mockResolvedValue('some diff');

      const { rerender } = render(
        <MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />
      );

      await vi.waitFor(() => {
        expect(mockGetGitDiff).toHaveBeenCalledTimes(1);
      });

      mockGetGitDiff.mockClear();
      mockStoreState.openTabs = [
        { id: '/proj/note.md', path: '/proj/note.md', name: 'note.md', isDirty: true },
      ];
      rerender(<MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />);

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(mockGetGitDiff).not.toHaveBeenCalled();
    });

    it('refetches when git status for the file changes', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockStoreState.repoStates = {
        '/proj': { fileStatuses: [{ path: 'note.md', status: 'modified' }] },
      };
      mockGetGitDiff.mockResolvedValue('some diff');

      const { rerender } = render(
        <MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />
      );

      await vi.waitFor(() => {
        expect(mockGetGitDiff).toHaveBeenCalledTimes(1);
      });

      mockGetGitDiff.mockClear();
      mockStoreState.repoStates = { '/proj': { fileStatuses: [] } };
      rerender(<MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />);

      await vi.waitFor(() => {
        expect(mockGetGitDiff).toHaveBeenCalledWith('/proj', 'note.md');
      });
    });

    it('refetches when isDirty becomes false after save', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockStoreState.openTabs = [
        { id: '/proj/note.md', path: '/proj/note.md', name: 'note.md', isDirty: true },
      ];

      const { rerender } = render(
        <MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />
      );

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(mockGetGitDiff).not.toHaveBeenCalled();

      mockStoreState.openTabs = [
        { id: '/proj/note.md', path: '/proj/note.md', name: 'note.md', isDirty: false },
      ];
      rerender(<MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />);

      await vi.waitFor(() => {
        expect(mockGetGitDiff).toHaveBeenCalledWith('/proj', 'note.md');
      });
    });
  });

  describe('blame toggle', () => {
    it('shows the blame toggle on a real file tab when a project is open', () => {
      mockStoreState.repos = [ROOT_REPO];
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />);
      expect(screen.getByTestId('blame-toggle')).toBeInTheDocument();
    });

    it('toggles blame from the editor context menu', () => {
      mockStoreState.repos = [ROOT_REPO];
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" />);
      fireEvent.contextMenu(screen.getByTestId('markdown-editor'), { clientX: 60, clientY: 30 });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Blame' }));
      expect(mockStoreState.toggleBlame).toHaveBeenCalledOnce();
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('dismisses the editor context menu on an outside click', () => {
      mockStoreState.repos = [ROOT_REPO];
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" />);
      const editor = screen.getByTestId('markdown-editor');
      fireEvent.contextMenu(editor, { clientX: 60, clientY: 30 });
      expect(screen.getByRole('menu')).toBeInTheDocument();
      fireEvent.click(editor);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(mockStoreState.toggleBlame).not.toHaveBeenCalled();
    });

    it('hides the blame toggle without a project', () => {
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />);
      expect(screen.queryByTestId('blame-toggle')).not.toBeInTheDocument();
    });

    it('hides the blame toggle on a diff tab', () => {
      mockStoreState.repos = [ROOT_REPO];
      render(<MarkdownEditor content="diff" filePath="diff:unstaged:note.md" onChange={vi.fn()} />);
      expect(screen.queryByTestId('blame-toggle')).not.toBeInTheDocument();
    });

    it('does not load blame while the tab is dirty', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockStoreState.blameVisible = true;
      mockStoreState.openTabs = [
        { id: '/proj/note.md', path: '/proj/note.md', name: 'note.md', isDirty: true },
      ];

      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />);

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(mockStoreState.loadBlame).not.toHaveBeenCalled();
    });

    it('loads blame when visible and the file is clean', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockStoreState.blameVisible = true;
      mockStoreState.openTabs = [
        { id: '/proj/note.md', path: '/proj/note.md', name: 'note.md', isDirty: false },
      ];

      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" onChange={vi.fn()} />);

      await vi.waitFor(() => {
        expect(mockStoreState.loadBlame).toHaveBeenCalledWith('/proj', 'note.md');
      });
    });

    it('opens the diff for the historical filename when blame crosses a rename', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockStoreState.blameVisible = true;
      render(<MarkdownEditor content="# Hello" filePath="/proj/docs/note.md" />);
      const onHunkClick = mockBlameGutterReconfigure.mock.lastCall?.[1];
      expect(onHunkClick).toBeTypeOf('function');
      onHunkClick({ oid: 'abc1234', summary: 'write the note', sourcePath: 'note.md' });
      await waitFor(() => {
        expect(mockGetGitDiffCommit).toHaveBeenCalledWith('/proj', 'abc1234', 'note.md');
        expect(mockStoreState.setDiffTab).toHaveBeenCalledWith(
          'diff:rev:abc1234:/proj:note.md',
          expect.objectContaining({ filePath: 'note.md', patch: 'revision patch' })
        );
        expect(mockStoreState.openTab).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'diff:rev:abc1234:/proj:note.md' })
        );
      });
    });

    it('opens the cursor line revision from the keyboard context menu', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockStoreState.blameVisible = true;
      mockStoreState.blameByPath = {
        '/proj/note.md': [{ oid: 'abc1234', summary: 'write the note' }],
      };
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" />);
      fireEvent.keyDown(screen.getByTestId('cm-editor'), { key: 'F10', shiftKey: true });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Open Blamed Revision' }));
      await waitFor(() => {
        expect(mockGetGitDiffCommit).toHaveBeenCalledWith('/proj', 'abc1234', 'note.md');
      });
    });
  });

  describe('save and focus loss', () => {
    const blur = (relatedTarget: EventTarget | null) =>
      mockEditorState.domHandlers.blur?.({ relatedTarget } as unknown as FocusEvent);

    it('saves on Mod-s while the editor has focus', () => {
      const onSave = vi.fn();
      render(<MarkdownEditor content="x" onSave={onSave} />);
      const binding = mockEditorState.keys.findLast((k) => k.key === 'Mod-s');
      expect(binding?.run()).toBe(true);
      expect(onSave).toHaveBeenCalledTimes(1);
    });

    it('reports focus leaving for something outside the editor', () => {
      const onBlur = vi.fn();
      render(<MarkdownEditor content="x" onBlur={onBlur} />);
      blur(document.body);
      expect(onBlur).toHaveBeenCalledTimes(1);
    });

    it('does not report focus moving into its own search panel', () => {
      const onBlur = vi.fn();
      render(<MarkdownEditor content="x" onBlur={onBlur} />);
      const panel = document.createElement('input');
      screen.getByTestId('cm-editor').appendChild(panel);
      blur(panel);
      expect(onBlur).not.toHaveBeenCalled();
    });

    it('does not report a blur from an editor that is being torn down', () => {
      const onBlur = vi.fn();
      const { unmount } = render(<MarkdownEditor content="x" onBlur={onBlur} />);
      const handlers = mockEditorState.domHandlers;
      unmount();
      handlers.blur?.({ relatedTarget: null } as unknown as FocusEvent);
      expect(onBlur).not.toHaveBeenCalled();
    });
  });
});
