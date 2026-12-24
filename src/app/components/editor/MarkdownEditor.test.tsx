import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockEditorState = vi.hoisted(() => ({
  onUpdate: undefined as ((update: unknown) => void) | undefined,
  addToHistory: { of: (value: unknown) => ({ type: 'addToHistory', value }) },
  dispatched: [] as Array<{ annotations?: unknown }>,
  domHandlers: {} as Record<string, (event: FocusEvent) => boolean>,
  keys: [] as Array<{ key: string; run: () => boolean }>,
  /** The word the mocked editor reports at any position. */
  word: null as { from: number; to: number } | null,
}));
import { MarkdownEditor } from './MarkdownEditor';
import { navigateFromCaret } from '@/lib/codeNavigation/activeNavigator';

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

const mockCodeNavigation = vi.hoisted(() => ({
  languages: [] as string[],
  host: undefined as
    | {
        projectRoot: () => string | null;
        indexState: () => string;
        filePath: () => string | null;
        showMenu: (menu: { x: number; y: number; pos: number }) => void;
        showResults: (results: unknown) => void;
        followsAtlas: () => boolean;
        showAtlas: (answer: unknown) => void;
      }
    | undefined,
  run: vi.fn(() => true),
  showInAtlas: vi.fn(() => true),
  /** Where the name under the pointer starts, as the extension reads it. */
  nameUnderPointer: null as number | null,
  reveal: vi.fn(),
}));
/** The props the editor last gave the panel, which is tested on its own. */
const mockAtlas = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock('@/app/components/atlas/AtlasPanel', () => ({
  AtlasPanel: (props: Record<string, unknown>) => {
    mockAtlas.props = props;
    return <div data-testid="atlas-panel" />;
  },
}));
vi.mock('./MarkdownPreview', () => ({
  MarkdownPreview: ({ content }: { content: string }) => (
    <div data-testid="markdown-preview">{content}</div>
  ),
}));
vi.mock('@/lib/tauri/codeNavigation', () => ({
  codeLanguages: async () => mockCodeNavigation.languages,
}));
vi.mock('@/lib/editor/codeNavigationExtension', () => ({
  codeNavigationExtension: (host: typeof mockCodeNavigation.host) => {
    mockCodeNavigation.host = host;
    return 'code-navigation-ext';
  },
  runCodeNavigation: mockCodeNavigation.run,
  showInAtlas: mockCodeNavigation.showInAtlas,
  nameStartUnder: () => mockCodeNavigation.nameUnderPointer,
}));
vi.mock('@/lib/editor/revealLocation', () => ({
  revealLocation: mockCodeNavigation.reveal,
  isRevealedLocation: (update: { revealed?: boolean }) => update.revealed === true,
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
  rootPath: null as string | null,
  codeIndexStatus: null as { state: string } | null,
  setSymbolResults: vi.fn(),
  atlasOpen: false,
  setAtlasOpen: vi.fn(),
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
    rootPath: mockStoreState.rootPath,
    codeIndexStatus: mockStoreState.codeIndexStatus,
    setSymbolResults: mockStoreState.setSymbolResults,
    atlasOpen: mockStoreState.atlasOpen,
    setAtlasOpen: mockStoreState.setAtlasOpen,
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
      wordAt: () => mockEditorState.word,
    };
    coordsAtPos = () => ({ left: 15, bottom: 20 });
    posAtCoords = () => 9;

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
    reconfigure(content: unknown) {
      return { reconfigured: content };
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
    mockStoreState.rootPath = null;
    mockStoreState.atlasOpen = false;
    mockStoreState.codeIndexStatus = null;
    mockAtlas.props = null;
    localStorage.clear();
    mockCodeNavigation.languages = [];
    mockEditorState.dispatched.length = 0;
    mockEditorState.word = null;
    mockCodeNavigation.nameUnderPointer = null;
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

    it('dismisses the editor context menu on an outside click', async () => {
      mockStoreState.repos = [ROOT_REPO];
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" />);
      const editor = screen.getByTestId('markdown-editor');
      fireEvent.contextMenu(editor, { clientX: 60, clientY: 30 });
      expect(screen.getByRole('menu')).toBeInTheDocument();
      // The menu takes presses from the turn after the one that opened it.
      await new Promise((resolve) => setTimeout(resolve, 0));
      fireEvent.mouseDown(editor);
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

  describe('jump to a location', () => {
    const file = { content: 'code', filePath: '/proj/sum.ts' };
    const jump = { path: '/proj/sum.ts', line: 2, column: 7, length: 5 };

    it('makes a jump that waits for its file, and says that it is made', () => {
      const onJumpDone = vi.fn();
      render(<MarkdownEditor {...file} pendingJump={jump} onJumpDone={onJumpDone} />);

      expect(mockCodeNavigation.reveal).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ dom: expect.anything() }),
        jump
      );
      expect(onJumpDone).toHaveBeenCalledExactlyOnceWith(jump);
    });

    it('jumps again for the same place, and not again for an unrelated render', () => {
      const { rerender } = render(<MarkdownEditor {...file} pendingJump={jump} />);

      rerender(<MarkdownEditor {...file} pendingJump={jump} onChange={vi.fn()} />);
      rerender(<MarkdownEditor {...file} pendingJump={jump} onJumpDone={vi.fn()} />);
      expect(mockCodeNavigation.reveal).toHaveBeenCalledTimes(1);

      rerender(<MarkdownEditor {...file} pendingJump={{ ...jump }} />);
      expect(mockCodeNavigation.reveal).toHaveBeenCalledTimes(2);
    });

    it('waits until the text on screen is that of the file', () => {
      const onJumpDone = vi.fn();
      const waiting = { ...file, pendingJump: jump, onJumpDone };
      // The tab is the new file already; the text is still the last file's.
      const { rerender } = render(
        <MarkdownEditor {...waiting} content="old text" contentPath="/proj/last.ts" />
      );
      expect(mockCodeNavigation.reveal).not.toHaveBeenCalled();
      expect(onJumpDone).not.toHaveBeenCalled();

      rerender(<MarkdownEditor {...waiting} contentPath="/proj/sum.ts" />);
      expect(mockCodeNavigation.reveal).toHaveBeenCalledExactlyOnceWith(expect.anything(), jump);
      expect(onJumpDone).toHaveBeenCalledExactlyOnceWith(jump);
      // The text was put in before the jump was made in it.
      const replaced = mockEditorState.dispatched.findIndex(
        (tr) => (tr as { changes?: { insert?: string } }).changes?.insert === 'code'
      );
      expect(replaced).toBeGreaterThanOrEqual(0);
    });

    it('leaves a jump for another file alone', () => {
      const onJumpDone = vi.fn();
      render(
        <MarkdownEditor
          {...file}
          pendingJump={{ ...jump, path: '/proj/other.ts' }}
          onJumpDone={onJumpDone}
        />
      );

      expect(mockCodeNavigation.reveal).not.toHaveBeenCalled();
      expect(onJumpDone).not.toHaveBeenCalled();
    });

    it('shows no selection menu for the name a jump selected', () => {
      render(<MarkdownEditor content="code" filePath="/proj/sum.ts" onSelectionSpawn={vi.fn()} />);
      const selectionUpdate = (revealed: boolean) => ({
        revealed,
        docChanged: false,
        selectionSet: true,
        transactions: [],
        state: {
          doc: { lineAt: () => ({ number: 1, from: 0 }), sliceString: () => 'total' },
          selection: { main: { head: 5, empty: false, from: 0, to: 5 } },
        },
      });

      act(() => mockEditorState.onUpdate?.(selectionUpdate(true)));
      expect(screen.queryByRole('button', { name: /spawn agent/i })).not.toBeInTheDocument();

      act(() => mockEditorState.onUpdate?.(selectionUpdate(false)));
      expect(screen.getByRole('button', { name: /spawn agent/i })).toBeInTheDocument();
    });
  });

  describe('code navigation', () => {
    const turnedOn = () =>
      mockEditorState.dispatched
        .flatMap((tr) => [(tr as { effects?: unknown }).effects].flat())
        .filter((effect) => (effect as { reconfigured?: unknown })?.reconfigured !== undefined)
        .some(
          (effect) => (effect as { reconfigured: unknown }).reconfigured === 'code-navigation-ext'
        );
    const renderCode = async (props: Partial<Parameters<typeof MarkdownEditor>[0]> = {}) => {
      mockCodeNavigation.languages = ['ts', 'tsx'];
      const view = render(<MarkdownEditor content="code" filePath="/proj/sum.ts" {...props} />);
      await waitFor(() => expect(turnedOn()).toBe(true));
      return view;
    };

    it('is on for a file type the backend lists', async () => {
      await renderCode();
    });

    it('stays off for a file type the backend does not list', async () => {
      mockCodeNavigation.languages = ['ts', 'tsx'];
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" />);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(turnedOn()).toBe(false);
    });

    it('stays off in browser mode, where no file type is listed', async () => {
      render(<MarkdownEditor content="code" filePath="/proj/sum.ts" />);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(turnedOn()).toBe(false);
    });

    it('answers the navigation commands from its caret while a code file is open', async () => {
      const { rerender } = await renderCode();

      expect(navigateFromCaret('usages')).toBe(true);
      expect(mockCodeNavigation.run).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ dom: expect.anything() }),
        'usages'
      );

      rerender(<MarkdownEditor content="# Hello" filePath="/proj/note.md" />);
      expect(navigateFromCaret('usages')).toBe(false);
      expect(mockCodeNavigation.run).toHaveBeenCalledOnce();
    });

    it('tells the extension whose text it holds, and nothing while a file is loading', async () => {
      const { rerender } = await renderCode({ contentPath: '/proj/sum.ts' });
      expect(mockCodeNavigation.host!.filePath()).toBe('/proj/sum.ts');

      // The tab is the next file; its text has not arrived.
      rerender(
        <MarkdownEditor content="code" filePath="/proj/next.ts" contentPath="/proj/sum.ts" />
      );
      expect(mockCodeNavigation.host!.filePath()).toBeNull();

      rerender(
        <MarkdownEditor content="next" filePath="/proj/next.ts" contentPath="/proj/next.ts" />
      );
      expect(mockCodeNavigation.host!.filePath()).toBe('/proj/next.ts');
    });

    it("takes the text to be the file's where nobody says whose it is", async () => {
      await renderCode();
      expect(mockCodeNavigation.host!.filePath()).toBe('/proj/sum.ts');
    });

    it('tells the extension which project is open', async () => {
      await renderCode();
      expect(mockCodeNavigation.host!.projectRoot()).toBeNull();
      mockStoreState.rootPath = '/proj';
      expect(mockCodeNavigation.host!.projectRoot()).toBe('/proj');
    });

    it('offers the three actions at the pointer when the extension asks for the menu', async () => {
      await renderCode();
      act(() => mockCodeNavigation.host!.showMenu({ x: 140, y: 60, pos: 87 }));

      const menu = screen.getByRole('menu', { name: 'Code navigation' });
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((item) => item.textContent)
      ).toEqual(['Go to Declaration', 'Find Usages', 'Show in Auric Atlas']);
      expect(menu.style.left).toBe('140px');
      expect(menu.style.top).toBe('60px');
    });

    it.each([
      ['Go to Declaration', 'declarations'],
      ['Find Usages', 'usages'],
    ])('runs %s for the pressed name and closes the menu', async (label, kind) => {
      await renderCode();
      act(() => mockCodeNavigation.host!.showMenu({ x: 140, y: 60, pos: 87 }));

      fireEvent.click(screen.getByRole('menuitem', { name: label }));

      expect(mockCodeNavigation.run).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ dom: expect.anything() }),
        kind,
        87
      );
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('puts the three actions into the editor menu for the name under the pointer', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockCodeNavigation.nameUnderPointer = 7;
      await renderCode();

      const rightClick = createEvent.contextMenu(screen.getByTestId('markdown-editor'));
      fireEvent(screen.getByTestId('markdown-editor'), rightClick);
      expect(rightClick.defaultPrevented).toBe(true);
      const items = within(screen.getByRole('menu', { name: 'Editor actions' })).getAllByRole(
        'menuitem'
      );
      expect(items.map((item) => item.textContent)).toEqual([
        'Go to Declaration',
        'Find Usages',
        'Show in Auric Atlas',
        'Blame',
      ]);
      expect(screen.getByRole('separator')).toBeInTheDocument();

      fireEvent.click(items[1]);
      expect(mockCodeNavigation.run).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        'usages',
        7
      );
    });

    it('offers only blame where the pointer is beside a name', async () => {
      mockStoreState.repos = [ROOT_REPO];
      // The nearest word is at 7; the pointer is in the empty space after the line.
      mockEditorState.word = { from: 7, to: 12 };
      mockCodeNavigation.nameUnderPointer = null;
      await renderCode();

      fireEvent.contextMenu(screen.getByTestId('markdown-editor'));

      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Blame']);
    });

    it('offers the actions for the name at the caret when the menu is asked for by key', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockEditorState.word = { from: 7, to: 12 };
      await renderCode();

      fireEvent.keyDown(screen.getByTestId('markdown-editor'), { key: 'F10', shiftKey: true });

      expect(screen.getAllByRole('menuitem')).toHaveLength(4);
    });

    it('leaves the right-click to the system in a file without blame, also on a name', async () => {
      mockEditorState.word = { from: 7, to: 12 };
      mockCodeNavigation.nameUnderPointer = 7;
      await renderCode();
      const editor = screen.getByTestId('markdown-editor');

      const rightClick = createEvent.contextMenu(editor);
      fireEvent(editor, rightClick);
      const menuKey = createEvent.keyDown(editor, { key: 'ContextMenu' });
      fireEvent(editor, menuKey);

      expect(rightClick.defaultPrevented).toBe(false);
      expect(menuKey.defaultPrevented).toBe(false);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('shows one menu at a time when a press is followed by a context menu event', async () => {
      mockStoreState.repos = [ROOT_REPO];
      mockCodeNavigation.nameUnderPointer = 7;
      await renderCode();

      act(() => mockCodeNavigation.host!.showMenu({ x: 140, y: 60, pos: 7 }));
      fireEvent.contextMenu(screen.getByTestId('markdown-editor'));
      expect(screen.getByRole('menu')).toHaveAccessibleName('Editor actions');

      act(() => mockCodeNavigation.host!.showMenu({ x: 140, y: 60, pos: 7 }));
      expect(screen.getByRole('menu')).toHaveAccessibleName('Code navigation');
    });

    it('drops the menu when another file takes the editor', async () => {
      const { rerender } = await renderCode();
      act(() => mockCodeNavigation.host!.showMenu({ x: 140, y: 60, pos: 87 }));

      rerender(<MarkdownEditor content="other" filePath="/proj/other.ts" />);

      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('jumps to a single declaration and lists everything else', async () => {
      const onOpenLocation = vi.fn();
      await renderCode({ onOpenLocation });
      const declaration = { path: '/proj/sum.ts', line: 2, column: 7, length: 5, lineText: '' };

      mockCodeNavigation.host!.showResults({
        kind: 'declarations',
        name: 'total',
        locations: [declaration],
      });
      expect(onOpenLocation).toHaveBeenCalledExactlyOnceWith(declaration);
      expect(mockStoreState.setSymbolResults).not.toHaveBeenCalled();

      const nothing = { kind: 'usages', name: 'total', locations: [] };
      mockCodeNavigation.host!.showResults(nothing);
      expect(mockStoreState.setSymbolResults).toHaveBeenCalledExactlyOnceWith(nothing);
    });

    it('marks usages that arrive while the project is still being scanned', async () => {
      await renderCode();
      const usages = { kind: 'usages', name: 'total', locations: [] };
      mockStoreState.codeIndexStatus = { state: 'scanning' };
      try {
        mockCodeNavigation.host!.showResults(usages);
        expect(mockStoreState.setSymbolResults).toHaveBeenCalledExactlyOnceWith({
          ...usages,
          whileIndexing: true,
        });
      } finally {
        mockStoreState.codeIndexStatus = null;
      }
    });

    it('tells the extension how far the project scan is', async () => {
      await renderCode();
      expect(mockCodeNavigation.host!.indexState()).toBe('none');

      mockStoreState.codeIndexStatus = { state: 'scanning' };
      expect(mockCodeNavigation.host!.indexState()).toBe('scanning');

      mockStoreState.codeIndexStatus = { state: 'ready' };
      expect(mockCodeNavigation.host!.indexState()).toBe('ready');
    });
  });

  describe('the side of the split', () => {
    it('gives the editor the whole room until something is shown beside it', () => {
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" />);

      expect(screen.getByTestId('editor-split')).toContainElement(
        screen.getByTestId('markdown-editor')
      );
      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    });

    it('shows the Markdown preview beside the editor, behind one divider', () => {
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" />);

      fireEvent.click(screen.getByTestId('preview-toggle'));
      expect(screen.getByTestId('markdown-preview')).toHaveTextContent('# Hello');
      expect(screen.getByRole('separator', { name: 'Resize preview' })).toBeInTheDocument();
      expect(screen.getByTestId('preview-toggle')).toHaveTextContent('Hide Preview');

      fireEvent.click(screen.getByTestId('preview-toggle'));
      expect(screen.queryByTestId('markdown-preview')).not.toBeInTheDocument();
      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    });

    it('keeps the editor that is there when the preview opens', () => {
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" />);
      const editor = screen.getByTestId('cm-editor');

      fireEvent.click(screen.getByTestId('preview-toggle'));

      expect(screen.getByTestId('cm-editor')).toBe(editor);
    });
  });

  describe('Auric Atlas', () => {
    const map = { symbol: { name: 'total', kind: 'variable' }, usedBy: [], mentions: [] };
    const renderCode = async (props: Partial<Parameters<typeof MarkdownEditor>[0]> = {}) => {
      mockCodeNavigation.languages = ['ts', 'tsx'];
      const view = render(<MarkdownEditor content="code" filePath="/proj/sum.ts" {...props} />);
      await waitFor(() => expect(mockCodeNavigation.host).toBeDefined());
      return view;
    };
    const renderOpen = async (props: Partial<Parameters<typeof MarkdownEditor>[0]> = {}) => {
      mockStoreState.atlasOpen = true;
      const view = await renderCode(props);
      await screen.findByTestId('atlas-panel');
      return view;
    };
    const panel = () => mockAtlas.props as Record<string, (...args: unknown[]) => void>;

    it('stays away while it is closed', async () => {
      await renderCode();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(screen.queryByTestId('atlas-panel')).not.toBeInTheDocument();
      expect(mockCodeNavigation.host!.followsAtlas()).toBe(false);
      expect(mockCodeNavigation.showInAtlas).not.toHaveBeenCalled();
    });

    it('stands beside a code file while it is open, behind the divider of the split', async () => {
      await renderOpen();

      expect(screen.getByTestId('editor-split')).toContainElement(
        screen.getByTestId('atlas-panel')
      );
      expect(screen.getByRole('separator', { name: 'Resize Auric Atlas' })).toBeInTheDocument();
      expect(mockAtlas.props).toMatchObject({
        view: null,
        openPath: '/proj/sum.ts',
        loading: false,
        pinned: false,
        indexing: false,
      });
    });

    it('asks for the map of the name under the caret when it opens', async () => {
      await renderOpen();

      expect(mockCodeNavigation.showInAtlas).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ dom: expect.anything() })
      );
      expect(mockCodeNavigation.host!.followsAtlas()).toBe(true);
    });

    it('is not shown beside a file without code navigation', async () => {
      mockStoreState.atlasOpen = true;
      mockCodeNavigation.languages = ['ts', 'tsx'];
      render(<MarkdownEditor content="# Hello" filePath="/proj/note.md" />);
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(screen.queryByTestId('atlas-panel')).not.toBeInTheDocument();
    });

    it('shows a map as soon as the extension hands one over', async () => {
      await renderOpen();

      act(() => mockCodeNavigation.host!.showAtlas('loading'));
      expect(mockAtlas.props).toMatchObject({ view: null, loading: true });

      act(() => mockCodeNavigation.host!.showAtlas(map));
      expect(mockAtlas.props).toMatchObject({ view: map, loading: false });
    });

    it('keeps the last map where the caret is on no symbol', async () => {
      await renderOpen();
      act(() => mockCodeNavigation.host!.showAtlas(map));

      act(() => mockCodeNavigation.host!.showAtlas('loading'));
      act(() => mockCodeNavigation.host!.showAtlas(null));

      expect(mockAtlas.props).toMatchObject({ view: map, loading: false });
    });

    it('stops following the caret while the map is pinned, and catches up when unpinned', async () => {
      await renderOpen();
      mockCodeNavigation.showInAtlas.mockClear();

      act(() => panel().onTogglePin());
      expect(mockAtlas.props).toMatchObject({ pinned: true });
      expect(mockCodeNavigation.host!.followsAtlas()).toBe(false);
      expect(mockCodeNavigation.showInAtlas).not.toHaveBeenCalled();

      act(() => panel().onTogglePin());
      expect(mockAtlas.props).toMatchObject({ pinned: false });
      expect(mockCodeNavigation.host!.followsAtlas()).toBe(true);
      expect(mockCodeNavigation.showInAtlas).toHaveBeenCalledOnce();
    });

    it('closes from its own button', async () => {
      await renderOpen();
      panel().onClose();
      expect(mockStoreState.setAtlasOpen).toHaveBeenCalledExactlyOnceWith(false);
    });

    it('opens the place of a box through the jump of the editor', async () => {
      const onOpenLocation = vi.fn();
      await renderOpen({ onOpenLocation });
      const place = { path: '/proj/other.ts', line: 2, column: 7, length: 5, lineText: '' };

      panel().onOpenLocation(place);

      expect(onOpenLocation).toHaveBeenCalledExactlyOnceWith(place);
    });

    it('lists what a large map leaves out in the results dialog', async () => {
      await renderOpen();
      const rest = { kind: 'usages', name: 'total', locations: [] };

      panel().onShowList(rest);

      expect(mockStoreState.setSymbolResults).toHaveBeenCalledExactlyOnceWith(rest);
    });

    it('tells the panel the project', async () => {
      mockStoreState.rootPath = '/proj';
      await renderOpen();

      expect(mockAtlas.props).toMatchObject({ rootPath: '/proj' });
    });

    describe('during the project scan', () => {
      /** The scan moves on, and the editor is drawn again as a store change would do it. */
      const scan = (state: string, { rerender }: Awaited<ReturnType<typeof renderOpen>>) => {
        mockStoreState.codeIndexStatus = { state };
        rerender(<MarkdownEditor content="code" filePath="/proj/sum.ts" />);
      };
      const arrives = (answer: unknown) => act(() => mockCodeNavigation.host!.showAtlas(answer));

      it('notes on a map that it arrived during the scan', async () => {
        mockStoreState.codeIndexStatus = { state: 'scanning' };
        await renderOpen();
        expect(mockAtlas.props).toMatchObject({ view: null, indexing: false });

        arrives(map);

        expect(mockAtlas.props).toMatchObject({ view: map, indexing: true });
      });

      it('leaves a map from before the scan without the note', async () => {
        const editor = await renderOpen();
        arrives(map);

        scan('scanning', editor);

        expect(mockAtlas.props).toMatchObject({ view: map, indexing: false });
      });

      it('asks again once when the scan ends, and the new map has no note', async () => {
        mockStoreState.codeIndexStatus = { state: 'scanning' };
        const editor = await renderOpen();
        arrives(map);
        mockCodeNavigation.showInAtlas.mockClear();

        scan('scanning', editor);
        expect(mockCodeNavigation.showInAtlas).not.toHaveBeenCalled();

        scan('ready', editor);
        // No place asked by hand: the map is asked for at the caret.
        expect(mockCodeNavigation.showInAtlas).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ dom: expect.anything() }),
          undefined
        );
        // Until the new map is in, the old one is still the incomplete one.
        arrives('loading');
        expect(mockAtlas.props).toMatchObject({ view: map, indexing: true });

        const complete = { ...map, usedBy: [{ path: '/proj/other.ts', locations: [] }] };
        arrives(complete);
        scan('ready', editor);

        expect(mockAtlas.props).toMatchObject({ view: complete, indexing: false });
        expect(mockCodeNavigation.showInAtlas).toHaveBeenCalledOnce();
      });

      it('keeps the note where the caret is on no symbol after the scan', async () => {
        mockStoreState.codeIndexStatus = { state: 'scanning' };
        const editor = await renderOpen();
        arrives(map);

        scan('ready', editor);
        arrives('loading');
        arrives(null);

        expect(mockAtlas.props).toMatchObject({ view: map, loading: false, indexing: true });
      });

      it('does not ask when the scan ends and the map is from before it', async () => {
        const editor = await renderOpen();
        arrives(map);
        mockCodeNavigation.showInAtlas.mockClear();

        scan('scanning', editor);
        scan('ready', editor);

        expect(mockCodeNavigation.showInAtlas).not.toHaveBeenCalled();
      });

      it('keeps a pinned map and its note when the scan ends', async () => {
        mockStoreState.codeIndexStatus = { state: 'scanning' };
        const editor = await renderOpen();
        arrives(map);
        act(() => panel().onTogglePin());
        mockCodeNavigation.showInAtlas.mockClear();

        scan('ready', editor);

        expect(mockCodeNavigation.showInAtlas).not.toHaveBeenCalled();
        expect(mockAtlas.props).toMatchObject({ view: map, pinned: true, indexing: true });

        // Unpinned, it catches up with the caret as always: one question, not two.
        act(() => panel().onTogglePin());
        expect(mockCodeNavigation.showInAtlas).toHaveBeenCalledOnce();
      });
    });

    it('marks the file the editor moved on to', async () => {
      const { rerender } = await renderOpen();

      rerender(<MarkdownEditor content="other" filePath="/proj/other.ts" />);

      expect(mockAtlas.props).toMatchObject({ openPath: '/proj/other.ts' });
    });

    it('keeps the buttons of the editor out of the panel', async () => {
      mockStoreState.repos = [ROOT_REPO];
      await renderOpen();

      const editorPane = screen.getByTestId('markdown-editor').parentElement!;
      expect(editorPane).toContainElement(screen.getByTestId('blame-toggle'));
      expect(editorPane).not.toContainElement(screen.getByTestId('atlas-panel'));
    });

    describe('"Show in Auric Atlas"', () => {
      const choose = () => {
        act(() => mockCodeNavigation.host!.showMenu({ x: 140, y: 60, pos: 87 }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'Show in Auric Atlas' }));
      };

      it('opens the panel and asks for the map of the pressed name', async () => {
        const { rerender } = await renderCode();

        choose();

        expect(mockStoreState.setAtlasOpen).toHaveBeenCalledExactlyOnceWith(true);
        expect(mockCodeNavigation.showInAtlas).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ dom: expect.anything() }),
          87
        );
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();

        // The panel opening does not ask a second time, for the caret.
        mockStoreState.atlasOpen = true;
        rerender(<MarkdownEditor content="code" filePath="/proj/sum.ts" />);
        await screen.findByTestId('atlas-panel');
        expect(mockCodeNavigation.showInAtlas).toHaveBeenCalledOnce();
      });

      it('asks in the open panel without opening it again, also while it is pinned', async () => {
        await renderOpen();
        act(() => panel().onTogglePin());
        mockCodeNavigation.showInAtlas.mockClear();

        choose();

        expect(mockStoreState.setAtlasOpen).not.toHaveBeenCalled();
        expect(mockCodeNavigation.showInAtlas).toHaveBeenCalledExactlyOnceWith(
          expect.anything(),
          87
        );
        expect(mockAtlas.props).toMatchObject({ pinned: true });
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
