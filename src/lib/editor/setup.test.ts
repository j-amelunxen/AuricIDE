import { describe, expect, it, vi } from 'vitest';

// Mock heavy editor dependencies so this test file stays fast
vi.mock('@codemirror/lang-markdown', () => ({
  markdown: () => ['markdown-ext'],
  markdownLanguage: {},
}));
vi.mock('@codemirror/language-data', () => ({ languages: [] }));
vi.mock('@codemirror/lang-javascript', () => ({
  javascript: (opts?: unknown) => ['js-ext', opts],
}));
vi.mock('@codemirror/lang-rust', () => ({ rust: () => ['rust-ext'] }));
vi.mock('@codemirror/lang-go', () => ({ go: () => ['go-ext'] }));
vi.mock('@codemirror/lang-python', () => ({ python: () => ['python-ext'] }));
vi.mock('@codemirror/lang-html', () => ({ html: () => ['html-ext'] }));
vi.mock('@codemirror/lang-css', () => ({ css: () => ['css-ext'] }));
vi.mock('@codemirror/lang-json', () => ({
  json: () => ['json-ext'],
  jsonParseLinter: () => () => [],
}));
vi.mock('@codemirror/lang-xml', () => ({ xml: () => ['xml-ext'] }));
vi.mock('@codemirror/lang-yaml', () => ({ yaml: () => ['yaml-ext'] }));
vi.mock('@codemirror/language', () => ({
  StreamLanguage: { define: (parser: unknown) => ['stream-ext', parser] },
}));
vi.mock('@codemirror/legacy-modes/mode/shell', () => ({ shell: 'shell-parser' }));
vi.mock('@codemirror/legacy-modes/mode/dockerfile', () => ({ dockerFile: 'dockerfile-parser' }));
vi.mock('@codemirror/legacy-modes/mode/groovy', () => ({ groovy: 'groovy-parser' }));

vi.mock('@/lib/store', () => ({
  useStore: Object.assign(vi.fn(), {
    getState: vi.fn(() => ({
      linkIndex: new Map(),
      lintConfig: { enabled: true, disabledRules: new Set() },
      allFilePaths: [],
      customSlashCommands: [],
      enableDeepNlp: false,
      setDiagnostics: vi.fn(),
    })),
  }),
}));

// Stub all the editor extensions that pull in heavy deps
vi.mock('@/lib/editor/auricTheme', () => ({ auricTheme: [], auricHighlightStyle: [] }));
vi.mock('@/lib/editor/nlpHighlightExtension', () => ({ nlpHighlightExtension: [] }));
vi.mock('@/lib/nlp/deepHighlightExtension', () => ({ deepHighlightExtension: [] }));
vi.mock('@/lib/editor/mermaidWidgetExtension', () => ({ mermaidWidgetExtension: [] }));
vi.mock('@/lib/editor/markdownTableWidgetExtension', () => ({ markdownTableWidgetExtension: [] }));
vi.mock('@/lib/editor/wikiLinkExtension', () => ({ wikiLinkExtension: [] }));
vi.mock('@/lib/editor/wikiLinkBrokenExtension', () => ({
  brokenLinksSetFacet: { of: () => [] },
  wikiLinkBrokenExtension: [],
}));
vi.mock('@/lib/editor/wikiLinkCompletionExtension', () => ({
  wikiLinkCompletion: () => null,
  headingProviderFacet: { of: () => [] },
}));
vi.mock('@/lib/editor/markdownFoldExtension', () => ({ markdownFoldExtension: [] }));
vi.mock('@/lib/editor/markdownCompletionSource', () => ({
  codeFenceLanguageSource: () => null,
  headingLevelSource: () => null,
  linkTargetSource: () => null,
  imageTargetSource: () => null,
}));
vi.mock('@/lib/editor/wikiLinkHoverExtension', () => ({
  wikiLinkHoverExtension: [],
  previewFetcherFacet: { of: () => [] },
  navigateCallbackFacet: { of: () => [] },
}));
vi.mock('@/lib/editor/renameHeadingExtension', () => ({
  renameHeadingExtension: [],
  renameHeadingCallbackFacet: { of: () => [] },
}));
vi.mock('@/lib/editor/findReferencesExtension', () => ({
  findReferencesKeymap: [],
  showReferencesFacet: { of: () => [] },
}));
vi.mock('@/lib/editor/slashCommandSource', () => ({
  slashCommandSource: () => null,
  slashCommandsFacet: { of: () => [] },
  slashCommandRenderOption: { position: 50, render: () => null },
  mergeSlashCommands: (d: unknown[]) => d,
  slashCommands: [],
}));
vi.mock('@/lib/editor/markdownLintExtension', () => ({
  markdownLintExtension: ['markdown-lint-ext'],
  lintConfigFacet: { of: () => [] },
  headingIndexForLintFacet: { of: () => [] },
}));
vi.mock('@/lib/editor/jsonLintExtension', () => ({
  jsonLintExtension: ['json-lint-ext'],
}));
vi.mock('@/lib/editor/xmlLintExtension', () => ({
  xmlLintExtension: ['xml-lint-ext'],
}));
vi.mock('@/lib/editor/yamlLintExtension', () => ({
  yamlLintExtension: ['yaml-lint-ext'],
}));
vi.mock('@/lib/editor/gitGutterExtension', () => ({
  createGitGutter: (changes: unknown[]) => ['git-gutter-ext', changes],
}));
vi.mock('@codemirror/autocomplete', () => ({
  autocompletion: () => [],
  completionKeymap: [],
}));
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
vi.mock('@codemirror/lint', () => ({
  lintKeymap: [],
  linter: () => [],
  lintGutter: () => [],
}));
vi.mock('@codemirror/view', () => ({
  EditorView: { lineWrapping: [], updateListener: { of: () => [] } },
  keymap: { of: () => [] },
  lineNumbers: () => [],
}));
vi.mock('./externalContentSync', () => ({ editorHistory: () => [] }));
vi.mock('@codemirror/state', () => ({
  EditorState: { create: (cfg: unknown) => cfg },
  Compartment: class {
    of() {
      return [];
    }
    reconfigure() {
      return [];
    }
  },
  Facet: { define: () => ({ of: () => [] }) },
}));

import {
  buildHeadingTitleIndex,
  getLanguageExtension,
  getLintableFileType,
  lintExtensionFor,
} from './setup';
import { useStore } from '@/lib/store';

describe('getLanguageExtension', () => {
  it('returns markdown for .md files', () => {
    const ext = getLanguageExtension('readme.md');
    expect(ext).toEqual(['markdown-ext']);
  });

  it('returns markdown for .markdown files', () => {
    const ext = getLanguageExtension('notes.markdown');
    expect(ext).toEqual(['markdown-ext']);
  });

  it('returns markdown when no path given', () => {
    const ext = getLanguageExtension();
    expect(ext).toEqual(['markdown-ext']);
  });

  it('returns javascript for .js files', () => {
    expect(getLanguageExtension('app.js')).toEqual(['js-ext', undefined]);
  });

  it('returns typescript for .ts files', () => {
    expect(getLanguageExtension('app.ts')).toEqual(['js-ext', { typescript: true }]);
  });

  it('reads JSX in .jsx and .tsx files, and only there', () => {
    expect(getLanguageExtension('/src/View.jsx')).toEqual(['js-ext', { jsx: true }]);
    expect(getLanguageExtension('/src/View.tsx')).toEqual([
      'js-ext',
      { typescript: true, jsx: true },
    ]);
    // In a .ts file `<T>value` is a type assertion, which the JSX grammar would misread.
    expect(getLanguageExtension('/src/model.ts')).toEqual(['js-ext', { typescript: true }]);
  });

  it('highlights module-flavoured script files like their plain siblings', () => {
    expect(getLanguageExtension('/tool.mjs')).toEqual(getLanguageExtension('/tool.js'));
    expect(getLanguageExtension('/tool.cjs')).toEqual(getLanguageExtension('/tool.js'));
    expect(getLanguageExtension('/tool.mts')).toEqual(getLanguageExtension('/tool.ts'));
    expect(getLanguageExtension('/tool.cts')).toEqual(getLanguageExtension('/tool.ts'));
  });

  it('returns go for .go files', () => {
    expect(getLanguageExtension('/cmd/main.go')).toEqual(['go-ext']);
  });

  it('returns rust for .rs files', () => {
    const ext = getLanguageExtension('main.rs');
    expect(ext).toEqual(['rust-ext']);
  });

  it('returns python for .py files', () => {
    const ext = getLanguageExtension('script.py');
    expect(ext).toEqual(['python-ext']);
  });

  it('returns html for .html files', () => {
    const ext = getLanguageExtension('index.html');
    expect(ext).toEqual(['html-ext']);
  });

  it('returns css for .css files', () => {
    const ext = getLanguageExtension('styles.css');
    expect(ext).toEqual(['css-ext']);
  });

  it('returns json for .json files', () => {
    const ext = getLanguageExtension('config.json');
    expect(ext).toEqual(['json-ext']);
  });

  it('returns xml for .xml files', () => {
    const ext = getLanguageExtension('data.xml');
    expect(ext).toEqual(['xml-ext']);
  });

  it('returns xml for .svg files', () => {
    const ext = getLanguageExtension('icon.svg');
    expect(ext).toEqual(['xml-ext']);
  });

  it('returns xml for .xsl files', () => {
    const ext = getLanguageExtension('transform.xsl');
    expect(ext).toEqual(['xml-ext']);
  });

  it('returns xml for .xslt files', () => {
    const ext = getLanguageExtension('transform.xslt');
    expect(ext).toEqual(['xml-ext']);
  });

  it('returns xml for .xhtml files', () => {
    const ext = getLanguageExtension('page.xhtml');
    expect(ext).toEqual(['xml-ext']);
  });

  it('returns yaml for .yaml files', () => {
    const ext = getLanguageExtension('config.yaml');
    expect(ext).toEqual(['yaml-ext']);
  });

  it('returns yaml for .yml files', () => {
    const ext = getLanguageExtension('docker-compose.yml');
    expect(ext).toEqual(['yaml-ext']);
  });

  it('returns empty array for unknown extension', () => {
    const ext = getLanguageExtension('binary.exe');
    expect(ext).toEqual([]);
  });

  it('returns shell for .sh files', () => {
    const ext = getLanguageExtension('deploy.sh');
    expect(ext).toEqual(['stream-ext', 'shell-parser']);
  });

  it('returns shell for .bash files', () => {
    const ext = getLanguageExtension('profile.bash');
    expect(ext).toEqual(['stream-ext', 'shell-parser']);
  });

  it('returns shell for .zsh files', () => {
    const ext = getLanguageExtension('profile.zsh');
    expect(ext).toEqual(['stream-ext', 'shell-parser']);
  });

  it('returns shell for .ksh files', () => {
    const ext = getLanguageExtension('script.ksh');
    expect(ext).toEqual(['stream-ext', 'shell-parser']);
  });

  it('returns dockerfile syntax for a Dockerfile', () => {
    const ext = getLanguageExtension('Dockerfile');
    expect(ext).toEqual(['stream-ext', 'dockerfile-parser']);
  });

  it('returns groovy syntax for a Jenkinsfile', () => {
    const ext = getLanguageExtension('Jenkinsfile');
    expect(ext).toEqual(['stream-ext', 'groovy-parser']);
  });

  it('returns groovy syntax for .groovy files', () => {
    const ext = getLanguageExtension('build.groovy');
    expect(ext).toEqual(['stream-ext', 'groovy-parser']);
  });

  it('returns groovy syntax for .gradle files', () => {
    const ext = getLanguageExtension('build.gradle');
    expect(ext).toEqual(['stream-ext', 'groovy-parser']);
  });
});

describe('getLintableFileType', () => {
  it('returns markdown for .md files', () => {
    expect(getLintableFileType('readme.md')).toBe('markdown');
  });

  it('returns markdown for .markdown files', () => {
    expect(getLintableFileType('notes.markdown')).toBe('markdown');
  });

  it('returns markdown when no path given', () => {
    expect(getLintableFileType()).toBe('markdown');
  });

  it('returns markdown when undefined path given', () => {
    expect(getLintableFileType(undefined)).toBe('markdown');
  });

  it('returns json for .json files', () => {
    expect(getLintableFileType('config.json')).toBe('json');
  });

  it('returns xml for .xml files', () => {
    expect(getLintableFileType('data.xml')).toBe('xml');
  });

  it('returns xml for .svg files', () => {
    expect(getLintableFileType('icon.svg')).toBe('xml');
  });

  it('returns xml for .xsl files', () => {
    expect(getLintableFileType('transform.xsl')).toBe('xml');
  });

  it('returns xml for .xslt files', () => {
    expect(getLintableFileType('transform.xslt')).toBe('xml');
  });

  it('returns xml for .xhtml files', () => {
    expect(getLintableFileType('page.xhtml')).toBe('xml');
  });

  it('returns yaml for .yaml files', () => {
    expect(getLintableFileType('config.yaml')).toBe('yaml');
  });

  it('returns yaml for .yml files', () => {
    expect(getLintableFileType('docker-compose.yml')).toBe('yaml');
  });

  it('returns none for .ts files', () => {
    expect(getLintableFileType('app.ts')).toBe('none');
  });

  it('returns none for unknown extensions', () => {
    expect(getLintableFileType('binary.exe')).toBe('none');
  });

  it('returns none for .py files', () => {
    expect(getLintableFileType('script.py')).toBe('none');
  });
});

// Every markdown tab switch reconfigures the lint facets. Rebuilding the title
// map from an unchanged heading index hands the facet a new value for nothing.
describe('buildHeadingTitleIndex', () => {
  function withHeadingIndex(headings: Map<string, Array<{ title: string }>>) {
    const linkIndex = new Map([...headings].map(([path, list]) => [path, { headings: list }]));
    vi.mocked(useStore.getState).mockReturnValue({ linkIndex } as unknown as ReturnType<
      typeof useStore.getState
    >);
  }

  it('returns the same map while the heading index is unchanged', () => {
    withHeadingIndex(new Map([['/a.md', [{ title: 'Intro' }]]]));
    const first = buildHeadingTitleIndex();
    expect(first.get('/a.md')).toEqual(['Intro']);
    expect(buildHeadingTitleIndex()).toBe(first);
  });

  it('rebuilds once the heading index is replaced', () => {
    withHeadingIndex(new Map([['/a.md', [{ title: 'Intro' }]]]));
    const first = buildHeadingTitleIndex();
    withHeadingIndex(new Map([['/a.md', [{ title: 'Other' }]]]));
    expect(buildHeadingTitleIndex().get('/a.md')).toEqual(['Other']);
    expect(buildHeadingTitleIndex()).not.toBe(first);
  });
});

// The editor is created with this and reconfigured with it on every file
// switch; a reconfiguration that left the linter out switched linting off.
describe('lintExtensionFor', () => {
  it.each([
    ['/notes/a.md', 'markdown-lint-ext'],
    ['/data/b.json', 'json-lint-ext'],
    ['/data/c.xml', 'xml-lint-ext'],
  ])('carries the linter for %s', (path, linter) => {
    vi.mocked(useStore.getState).mockReturnValue({
      linkIndex: new Map(),
      lintConfig: { enabled: true, disabledRules: new Set() },
      allFilePaths: [],
    } as unknown as ReturnType<typeof useStore.getState>);
    expect(lintExtensionFor(path).flat()).toContain(linter);
  });

  it('carries nothing for a file without a linter', () => {
    expect(lintExtensionFor('/src/main.rs')).toEqual([]);
  });
});
