'use client';

import { isMarkdownPath } from '@/lib/markdown/markdownPath';
import { findWikiTargetPath, resolveWikiTarget } from '@/lib/markdown/wikiLinkParser';
import { useState, useEffect, useRef, useCallback } from 'react';
import { EditorView, keymap } from '@codemirror/view';
import { Compartment, Prec, StateEffect } from '@codemirror/state';
import { registerActiveEditor } from '@/lib/editor/format/activeEditor';
import { detachString } from '@/lib/detachString';
import {
  externalContentReplacement,
  isExternalContentSync,
} from '@/lib/editor/externalContentSync';
import { brokenLinksSetFacet } from '@/lib/editor/wikiLinkBrokenExtension';
import { headingProviderFacet } from '@/lib/editor/wikiLinkCompletionExtension';
import { useStore } from '@/lib/store';
import {
  slashCommandsFacet,
  mergeSlashCommands,
  slashCommands as defaultSlashCommands,
} from '@/lib/editor/slashCommandSource';
import { currentFilePathFacet, projectFilesFacet } from '@/lib/editor/editorFacets';
import {
  markdownLinkExtension,
  openMarkdownLink,
  openMarkdownPathFacet,
} from '@/lib/editor/markdownLinkExtension';
import {
  wikiLinkHoverExtension,
  previewFetcherFacet,
  navigateCallbackFacet,
  type PreviewFetcher,
  type NavigateCallback,
} from '@/lib/editor/wikiLinkHoverExtension';
import {
  renameHeadingExtension,
  renameHeadingCallbackFacet,
} from '@/lib/editor/renameHeadingExtension';
import { computeSectionExtraction } from '@/lib/refactoring/extractSection';
import { findAllReferences } from '@/lib/refactoring/findReferences';
import { MarkdownPreview } from './MarkdownPreview';
import { detectAsciiArt } from '@/lib/ascii-art/detector';
import { repairAsciiArt } from '@/lib/ascii-art/repair';
import { SelectionMenu } from './SelectionMenu';
import { AuricIcon } from '@/app/components/ui/AuricIcon';
import { ContextMenu } from '@/app/components/ui/ContextMenu';
import type { BlameHunk } from '@/lib/tauri/git';
import {
  createEditorState,
  getLanguageExtension,
  lintExtensionFor,
  markdownBlockWidgets,
} from '@/lib/editor/setup';
import { useEditorGitExtensions } from './markdown/useEditorGitExtensions';
import { EditorRefactoringDialogs } from './markdown/EditorRefactoringDialogs';

interface UniversalEditorProps {
  content: string;
  filePath?: string;
  scrollToLine?: number;
  onChange?: (content: string) => void;
  /** ⌘S while the editor has focus. */
  onSave?: () => void;
  /** Focus left the editor for something outside it (not its own panels). */
  onBlur?: () => void;
  onCursorChange?: (line: number, col: number) => void;
  onSelectionSpawn?: (selection: string) => void;
  onWikiLinkNavigate?: (targetPath: string) => void;
  onOpenMarkdownPath?: (path: string) => void;
  onExtractSectionReady?: (handler: (title: string, line: number) => void) => void;
}

export function MarkdownEditor({
  content,
  filePath,
  scrollToLine,
  onChange,
  onSave,
  onBlur,
  onCursorChange,
  onSelectionSpawn,
  onWikiLinkNavigate,
  onOpenMarkdownPath,
  onExtractSectionReady,
}: UniversalEditorProps) {
  const projectFiles = useStore((s) => s.allFilePaths);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [blameMenu, setBlameMenu] = useState<{
    x: number;
    y: number;
    filePath: string | undefined;
    revision: BlameHunk | null;
  } | null>(null);
  const [selection, setSelection] = useState('');
  const [selectionRange, setSelectionRange] = useState<{ from: number; to: number } | null>(null);
  const [isAsciiArt, setIsAsciiArt] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [renameDialog, setRenameDialog] = useState<{
    title: string;
    line: number;
    refCount: number;
  } | null>(null);
  const [extractDialog, setExtractDialog] = useState<{
    title: string;
    suggestedFileName: string;
    contentPreview: string;
    line: number;
  } | null>(null);

  // Refs keep callbacks stable across renders so the CodeMirror onUpdate
  // closure (captured once at mount) always calls the latest handler.
  const onChangeRef = useRef(onChange);
  const onCursorChangeRef = useRef(onCursorChange);
  const onSaveRef = useRef(onSave);
  const onBlurRef = useRef(onBlur);
  const filePathRef = useRef(filePath);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  useEffect(() => {
    onSaveRef.current = onSave;
    onBlurRef.current = onBlur;
    filePathRef.current = filePath;
  }, [onSave, onBlur, filePath]);
  useEffect(() => {
    onCursorChangeRef.current = onCursorChange;
  }, [onCursorChange]);

  const lastEmittedContentRef = useRef(content);
  const compartments = useRef<Record<string, Compartment>>({
    language: new Compartment(),
    nlp: new Compartment(),
    deepNlp: new Compartment(),
    mermaid: new Compartment(),
    wikiLink: new Compartment(),
    brokenLinks: new Compartment(),
    fold: new Compartment(),
    autocomplete: new Compartment(),
    filePaths: new Compartment(),
    hover: new Compartment(),
    headingProvider: new Compartment(),
    renameHeading: new Compartment(),
    findReferences: new Compartment(),
    lint: new Compartment(),
    slashCmds: new Compartment(),
    gitGutter: new Compartment(),
    blameGutter: new Compartment(),
  });

  useEffect(() => {
    if (!containerRef.current) return;
    const state = createEditorState({
      content,
      filePath,
      compartments: compartments.current,
      onUpdate: (update) => {
        if (update.docChanged && !isExternalContentSync(update) && onChangeRef.current) {
          const text = update.state.doc.toString();
          lastEmittedContentRef.current = text;
          onChangeRef.current(text);
        }
        if (update.selectionSet) {
          const main = update.state.selection.main;
          if (onCursorChangeRef.current) {
            const line = update.state.doc.lineAt(main.head);
            onCursorChangeRef.current(line.number, main.head - line.from + 1);
          }
          if (!main.empty) {
            const selectedText = update.state.doc.sliceString(main.from, main.to);
            setSelection(selectedText);
            setSelectionRange({ from: main.from, to: main.to });
            setIsAsciiArt(detectAsciiArt(selectedText));
            const coords = viewRef.current?.coordsAtPos(main.to);
            const rect = wrapperRef.current?.getBoundingClientRect();
            if (coords && rect) {
              setMenuPos({ x: coords.left - rect.left, y: coords.top - rect.top - 30 });
            }
          } else {
            setMenuPos(null);
            setSelection('');
            setSelectionRange(null);
            setIsAsciiArt(false);
          }
        }
      },
    });

    const view = new EditorView({
      state,
      parent: containerRef.current,
    });

    view.dispatch({
      effects: StateEffect.appendConfig.of([
        Prec.high(
          keymap.of([
            {
              key: 'Mod-s',
              run: () => {
                onSaveRef.current?.();
                return true;
              },
            },
          ])
        ),
        EditorView.domEventHandlers({
          blur: (event) => {
            // An editor being torn down (the tab became an image) is not
            // the person leaving the file.
            if (!view.dom.isConnected) return false;
            // The search panel and other editor panels live inside view.dom;
            // moving focus there is still editing this file.
            const next = event.relatedTarget;
            if (next instanceof Node && view.dom.contains(next)) return false;
            onBlurRef.current?.();
            return false;
          },
        }),
      ]),
    });

    viewRef.current = view;
    registerActiveEditor(view, () => filePathRef.current);
    return () => {
      registerActiveEditor(null);
      view.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { blameVisible, showBlameToggle, blamedRevisionAt, openBlameHunk } = useEditorGitExtensions(
    {
      viewRef,
      compartments,
      filePath,
    }
  );

  const showBlameMenu = (x: number, y: number, position?: number | null) => {
    const view = viewRef.current;
    const revision =
      blameVisible && view
        ? blamedRevisionAt(view.state.doc.lineAt(position ?? view.state.selection.main.head).number)
        : null;
    setBlameMenu({ x, y, filePath, revision });
  };

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const isMarkdown = !filePath || isMarkdownPath(filePath);

    view.dispatch({
      effects: [
        compartments.current.language.reconfigure(getLanguageExtension(filePath)),
        compartments.current.mermaid.reconfigure(isMarkdown ? markdownBlockWidgets : []),
        compartments.current.filePaths.reconfigure(projectFilesFacet.of(projectFiles)),
        compartments.current.headingProvider.reconfigure(
          isMarkdown
            ? headingProviderFacet.of((page) => {
                const { linkIndex, allFilePaths } = useStore.getState();
                const path =
                  page === ''
                    ? filePath
                    : findWikiTargetPath(allFilePaths, resolveWikiTarget(page));
                return (path && linkIndex.get(path)?.headings) || [];
              })
            : []
        ),
        compartments.current.brokenLinks.reconfigure(
          isMarkdown
            ? brokenLinksSetFacet.of(
                new Set(useStore.getState().brokenLinks?.get(filePath ?? '') || [])
              )
            : []
        ),
        compartments.current.lint.reconfigure(lintExtensionFor(filePath)),
        compartments.current.slashCmds.reconfigure(
          isMarkdown
            ? slashCommandsFacet.of(
                mergeSlashCommands(defaultSlashCommands, useStore.getState().customSlashCommands)
              )
            : []
        ),
        compartments.current.renameHeading.reconfigure(
          isMarkdown
            ? [
                renameHeadingExtension,
                renameHeadingCallbackFacet.of((title, line) => {
                  const state = useStore.getState();
                  const currentFile = filePath ?? '';
                  const currentFileName = currentFile.split('/').pop() ?? '';
                  const results = findAllReferences(title, 'heading', {
                    headingTarget: currentFileName,
                    entityIndex: state.entityIndex,
                    linkIndex: state.linkIndex,
                  });
                  setRenameDialog({ title, line, refCount: results.length });
                }),
              ]
            : []
        ),
      ],
    });
  }, [filePath, projectFiles]);

  // A lint setting changed: the facets carry the old one until reconfigured.
  const lintConfig = useStore((s) => s.lintConfig);
  const lintConfigApplied = useRef(lintConfig);
  useEffect(() => {
    const view = viewRef.current;
    if (!view || lintConfigApplied.current === lintConfig) return;
    lintConfigApplied.current = lintConfig;
    view.dispatch({ effects: compartments.current.lint.reconfigure(lintExtensionFor(filePath)) });
  }, [lintConfig, filePath]);

  useEffect(() => {
    if (!viewRef.current) return;
    if (content === lastEmittedContentRef.current) return;
    lastEmittedContentRef.current = content;
    if (content !== viewRef.current.state.doc.toString()) {
      const view = viewRef.current;
      for (const spec of externalContentReplacement(view.state, content)) view.dispatch(spec);
    }
  }, [content]);

  useEffect(() => {
    if (viewRef.current && scrollToLine) {
      const line = viewRef.current.state.doc.line(
        Math.min(scrollToLine, viewRef.current.state.doc.lines)
      );
      viewRef.current.dispatch({ selection: { anchor: line.from }, scrollIntoView: true });
    }
  }, [scrollToLine]);

  const handleExtractSection = useCallback(
    (_title: string, line: number) => {
      const extraction = computeSectionExtraction(content, line);
      if (!extraction) return;
      setExtractDialog({
        title: extraction.headingTitle,
        suggestedFileName: extraction.suggestedFileName,
        contentPreview: extraction.sectionContent.slice(0, 300),
        line,
      });
    },
    [content]
  );

  useEffect(() => {
    if (onExtractSectionReady) onExtractSectionReady(handleExtractSection);
  }, [onExtractSectionReady, handleExtractSection]);

  const handleFixAsciiArt = useCallback(() => {
    if (!viewRef.current || !selectionRange) return;
    const fixed = repairAsciiArt(selection);
    viewRef.current.dispatch({
      changes: { from: selectionRange.from, to: selectionRange.to, insert: fixed },
    });
    setMenuPos(null);
    setIsAsciiArt(false);
    setSelectionRange(null);
  }, [selection, selectionRange]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const previewCache = new Map<string, string>();
    const fetcher: PreviewFetcher = (target) => {
      const state = useStore.getState();
      const exists = !state.isBrokenLink(target);
      const cached = previewCache.get(target);
      if (exists && !cached) {
        const fullPath = findWikiTargetPath(state.allFilePaths, target);
        if (fullPath) {
          import('@/lib/tauri/fs').then((m) =>
            m.readFile(fullPath).then((c) =>
              // Detached: a bare slice would keep the whole linked file alive in the cache.
              previewCache.set(target, detachString(c.slice(0, 200)))
            )
          );
        }
      }
      return { exists, preview: cached ?? '' };
    };
    const navigate: NavigateCallback = (target) => onWikiLinkNavigate?.(target);
    view.dispatch({
      effects: compartments.current.hover.reconfigure(
        !filePath || isMarkdownPath(filePath)
          ? [
              ...wikiLinkHoverExtension,
              previewFetcherFacet.of(fetcher),
              navigateCallbackFacet.of(navigate),
              markdownLinkExtension,
              currentFilePathFacet.of(filePath ?? ''),
              ...(onOpenMarkdownPath ? [openMarkdownPathFacet.of(onOpenMarkdownPath)] : []),
            ]
          : []
      ),
    });
  }, [filePath, onOpenMarkdownPath, onWikiLinkNavigate]);

  const handlePreviewLink = (href: string) => {
    const view = viewRef.current;
    return view ? openMarkdownLink(view.state, href) : false;
  };

  const isMarkdown = !filePath || isMarkdownPath(filePath);
  const menuRevision = blameMenu?.revision;

  return (
    <div ref={wrapperRef} className="relative h-full w-full overflow-hidden bg-editor-bg">
      {(isMarkdown || showBlameToggle) && (
        <div className="absolute top-2 right-2 z-40 flex items-center gap-1.5">
          {showBlameToggle && (
            <button
              onClick={() => useStore.getState().toggleBlame()}
              aria-pressed={blameVisible}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium rounded-lg bg-panel-bg border border-white/10 transition shadow-lg ${
                blameVisible
                  ? 'text-primary border-primary/30'
                  : 'text-foreground-muted hover:text-primary hover:border-primary/30'
              }`}
              title={blameVisible ? 'Hide blame' : 'Show blame'}
              data-testid="blame-toggle"
            >
              <AuricIcon name="rate_review" className="text-sm" />
              Blame
            </button>
          )}
          {isMarkdown && (
            <button
              onClick={() => setShowPreview(!showPreview)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium rounded-lg bg-panel-bg border border-white/10 text-foreground-muted hover:text-primary hover:border-primary/30 transition shadow-lg"
              title={showPreview ? 'Hide preview' : 'Show preview'}
              data-testid="preview-toggle"
            >
              <AuricIcon name={showPreview ? 'visibility_off' : 'visibility'} className="text-sm" />
              {showPreview ? 'Hide Preview' : 'Show Preview'}
            </button>
          )}
        </div>
      )}

      <div className="flex h-full w-full">
        <div className={showPreview ? 'w-1/2 border-r border-white/10' : 'w-full'}>
          <div
            ref={containerRef}
            data-testid="markdown-editor"
            className="h-full w-full overflow-auto"
            onContextMenu={(event) => {
              if (!showBlameToggle) return;
              event.preventDefault();
              const { clientX: x, clientY: y } = event;
              const position = blameVisible ? viewRef.current?.posAtCoords({ x, y }) : null;
              showBlameMenu(x, y, position);
            }}
            onKeyDown={(event) => {
              const isMenuKey =
                event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');
              if (!showBlameToggle || !isMenuKey) return;
              event.preventDefault();
              const view = viewRef.current;
              const box =
                view?.coordsAtPos(view.state.selection.main.head) ??
                event.currentTarget.getBoundingClientRect();
              showBlameMenu(box.left, box.bottom);
            }}
          />
        </div>
        {showPreview && (
          <div className="w-1/2 h-full overflow-hidden">
            <MarkdownPreview content={content} onLinkClick={handlePreviewLink} />
          </div>
        )}
      </div>

      {blameMenu && showBlameToggle && blameMenu.filePath === filePath && (
        <ContextMenu
          x={blameMenu.x}
          y={blameMenu.y}
          compact
          ariaLabel="Editor actions"
          onClose={() => setBlameMenu(null)}
          options={[
            {
              label: blameVisible ? 'Hide Blame' : 'Blame',
              icon: 'rate_review',
              action: () => useStore.getState().toggleBlame(),
            },
            ...(menuRevision
              ? [
                  {
                    label: 'Open Blamed Revision',
                    action: () => void openBlameHunk(menuRevision),
                  },
                ]
              : []),
          ]}
        />
      )}

      <EditorRefactoringDialogs
        renameDialog={renameDialog}
        onCloseRenameDialog={() => setRenameDialog(null)}
        extractDialog={extractDialog}
        onCloseExtractDialog={() => setExtractDialog(null)}
        content={content}
        filePath={filePath}
        onChange={onChange}
        viewRef={viewRef}
      />

      {menuPos && (
        <SelectionMenu
          x={menuPos.x}
          y={menuPos.y}
          selection={selection}
          isAsciiArt={isAsciiArt}
          onSpawnAgent={(sel) => {
            onSelectionSpawn?.(sel);
            setMenuPos(null);
          }}
          onFixAsciiArt={handleFixAsciiArt}
        />
      )}
    </div>
  );
}
