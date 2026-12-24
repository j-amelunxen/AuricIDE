# Frontend, editor and explorer

[Developer guide index](README.md) · [Documentation index](../README.md)

Store ownership, IPC wrappers, UI composition, editing and file-tree behavior. See also the [architecture map](../architecture/README.md).

## State Management (Zustand)

All frontend state lives in one Zustand store. `src/lib/store/types.ts` owns the authoritative `StoreState` intersection and the `StoreGet`/`StoreSet` contracts derived from Zustand. Each slice is checked against that complete state; `createStore.ts` composes the 34 store slices and the overlay slice in their existing order. `index.ts` creates the application hook:

```typescript
// Each slice follows this pattern:
export const createPmSlice: StateCreator<StoreState, [], [], PmSlice> = (set, get) => ({ ... });

// Combined type in types.ts:
export type StoreState = FileTreeSlice & TabsSlice & GitSlice & PmSlice & ...;
```

Tests use `createTestStore(overrides)` from `src/lib/store/testing.ts`. It creates
fresh complete state through the same composition factory, with explicit typed
overrides for dependencies under test. A partial object must not masquerade as a
complete store: that hides missing sibling actions from the compiler and can
produce unhandled failures when a hook reaches them.

Key store slices:

| Slice                                                                                   | Key Concern                                                                           |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `pmSlice`                                                                               | Epics, tickets, test cases, dependencies; draft/persisted split with a `pmDirty` flag |
| `agentSlice`                                                                            | Running AI agents, per-agent logs, [fleet view state](agent-fleet.md)                 |
| `gitSlice`                                                                              | Branch, file statuses (A/M/D), staging, commit                                        |
| `fileTreeSlice`, `projectDbSlice`                                                       | Explorer tree; project SQLite init/close lifecycle                                    |
| `tabsSlice`                                                                             | Open editor tabs and active tab                                                       |
| `qaSlice`                                                                               | Test-coverage summary, per-file coverage, heatmap config                              |
| `canvasSlice`                                                                           | XYFlow nodes/edges for workflow canvas                                                |
| `uiSlice`                                                                               | Modal open/closed states, panel visibility                                            |
| `diagnosticsSlice`                                                                      | remark-lint errors keyed by file path                                                 |
| `goalsSlice`                                                                            | Goal hierarchy trees, satisfaction predicates, step states                            |
| `requirementsSlice`                                                                     | Application invariants, test links, freshness checks                                  |
| `conductorSlice`                                                                        | Conductor run status, judge backend evaluation loops                                  |
| `recentProjectsSlice`, `starredProjectsSlice`                                           | Multi-project history, pinned shortcuts                                               |
| `wikiLinkSlice`, `entityIndexSlice`                                                     | WikiLinks graph and each file's headings, NLP entity index                            |
| `blueprintsSlice`, `obsidianCanvasSlice`, `excalidrawSlice`                             | Canvas blueprints, Obsidian canvas view, Excalidraw scenes                            |
| `slashCommandSlice`, `commandUsageSlice`, `scratchSlice`                                | Slash commands, usage telemetry, scratchpad                                           |
| `toastSlice`, `notificationsSlice`, `schedulesSlice`, `skillComboSlice`, `overlaySlice` | System toasts, notification bus, recurring schedules, skill combos, overlay stack     |
| `inboxSlice`                                                                            | App-level GTD inbox: captured items, project assignment, cross-project PM overview    |

**PM draft pattern:** `pmDraftEpics` holds in-progress edits; `pmEpics` is the last-persisted snapshot. `savePmData()` flushes drafts to SQLite via IPC.

## Tauri IPC Pattern

All IPC wrappers live in `src/lib/tauri/*.ts`. They share one helper —
`src/lib/tauri/invoke.ts` — rather than each repeating the dynamic import:

```typescript
import { invoke } from './invoke';

export async function requirementsLoad(projectPath: string): Promise<RequirementsState> {
  return await invoke<RequirementsState>('requirements_load', { projectPath });
}
```

The import stays lazy so browser and test environments don't break on load, and
`resolveTauriInvoke` does two things a hand-rolled copy misses: it unwraps
`mod.invoke ?? mod.default?.invoke` (bundlers disagree on the shape), and it
throws `Tauri IPC is unavailable (<cmd>)` instead of calling `undefined(...)`.
Import the helper; don't re-implement it.

Rust commands are registered in `src-tauri/src/lib.rs` with `#[tauri::command]` and wired up in `.invoke_handler(tauri::generate_handler![...])`.

**In tests**, mock the IPC layer:

```typescript
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => mockData) }));
```

## Main Page Structure

`src/app/page.tsx` (the main page) splits concerns into three hooks:

- `useIDEState()` – derives all state from the store
- `useIDEHandlers()` – event handlers and computed props
- `useIDEActions()` – side-effect setup (file watcher, Tauri event listeners)

The active tab type determines which viewer renders: `MarkdownEditor` (CodeMirror), `CanvasView` (XYFlow), `MindmapView`, `DiffViewer`, `ImageViewer`, `VideoViewer`, `PDFViewer`, `HtmlViewer`, `ObsidianCanvasView`, `ExcalidrawViewer`, or `WorkView`.

Shared frontend contracts live below the UI and IPC layers: domain types in
`src/lib/{agents,goals,pm,quickAccess}/types.ts`, UI-shell contracts in
`lib/ide/types.ts`, `lib/settings/types.ts`, `lib/terminal/types.ts`, and menu
options in `lib/ui/contextMenu.ts`. Shared UI primitives live in
`src/app/components/ui`; pure explorer tree helpers live in `lib/explorer/fileTree.ts`.
Import contracts from their library owner instead of re-exporting them from a
component or IPC wrapper. MCP uses domain types without importing `lib/tauri`.

Shared diff rendering and shortcuts live in `components/diff`, consumed by the
editor wrapper and git review/merge views. Markdown parsers and `LinkIndexEntry`
live in `lib/markdown`; `EntityOccurrence` lives in `lib/nlp/nlpTypes.ts` and
`ReferenceResult` in `lib/refactoring/types.ts`. Import these contracts directly
instead of through index slices or the reference computation module.

Pure goal rules live in `src/lib/goals/model/`: tree traversal/moves,
satisfaction/completion/progress and dependency adapters. Import them directly
instead of through `goalsSlice`. Store draft rebasing and mutation timestamps
remain in `lib/store`; the model does not load store initialization or IPC.

## CodeMirror Editor

`src/lib/editor/setup.ts` assembles the editor state. Each feature is a separate extension:

- `auricTheme` / `auricHighlightStyle` – theme styling and Markdown token colours
- `getLanguageExtension` – syntax highlighting by file extension (JSX in `.jsx`/`.tsx`, Go, …)
- `nlpHighlightExtension` – synchronous marking of **actionable** spans: entities,
  keywords and prompt-framework labels. It never colours word classes; POS
  highlighting was deliberately removed. See [docs/semantic-markdown-highlighting.md](../semantic-markdown-highlighting.md).
- `deepHighlightExtension` – async Transformers.js NER plus paragraph intent
  classification (`src/lib/nlp/`, not `src/lib/editor/`)
- `mermaidWidgetExtension` / `markdownTableWidgetExtension` – rendered Mermaid diagrams
  (zoom, fit, scrolling) and GFM tables, see [rendered blocks](#rendered-blocks-in-markdown)
- `markdownLinkExtension` – Cmd/Ctrl-press on a relative Markdown link opens the destination in a tab
- `codeNavigationExtension` – occurrence marks, Cmd/Ctrl-press on a name, `F12`, `Shift-F12`,
  `Alt-F7` and the Auric Atlas requests; see [code navigation](code-navigation.md)
- `wikiLink broken/hover/completion extensions` – `[[WikiLink]]` completion, hover popups, and broken link markers
- `markdownFoldExtension` – heading-based section folding
- `createGitGutter` – per-line git status in gutter
- `markdownLintExtension` / `jsonLintExtension` / `xmlLintExtension` / `yamlLintExtension` – real-time diagnostics
- `renameHeadingExtension` / `findReferencesExtension` – markdown refactoring actions

Shared helpers behind them:

- `modifierPress` – what counts as a modifier press (on macOS only Cmd, because Ctrl with
  the primary button is the context menu) and how a press is taken while an answer is fetched
- `modifierHoverTarget` – while Cmd/Ctrl is held, marks what a press under the pointer would
  open; one mark per kind of target, late answers allowed
- `revealLocation` – selects and centres the place of a jump; the selection it makes does not
  open the selection menu
- `splitShare` – the width rules of the editor split

`codeNavigationExtension` is filled in through a compartment once `code_languages` has listed
the file types. It talks to the app through a `CodeNavigationHost`, provided by
`components/editor/markdown/useEditorCodeNavigation`; `useAtlasMap` keeps the state of the map.

### Jumps and the location list

A jump (Find in Files, Go to Declaration, Find Usages, Auric Atlas) is **one pending event**.
`openLocation` (`useIDEHandlers`) shows the tab and hands the place to `usePendingJump`. The
newest jump replaces an older one, and it is dropped when another tab is shown. The editor
makes it once it shows that file **with that file's text** (`contentPath`) and reports it with
`onJumpDone`, so it never runs twice. The same `contentPath` check keeps navigation from
asking about the previous file's text while a new tab loads.

Find in Files and the results dialog share `components/ide/LocationList` (rows grouped by
file, keyboard selection) inside `SearchPaletteModal`, whose search field is a combobox that
points at the selected row.

### The editor split

`components/editor/EditorSplit` puts one side pane next to the editor: the Markdown preview,
or Auric Atlas beside a code file. The divider can be dragged (and moved by keyboard). The
width is kept as a share of the split (`editorSplitShare`), starting at one half. The editor
keeps at least 240 px; a side that would get less than 200 px is left out until there is room.

### Rendered blocks in Markdown

`renderedBlockWidget` holds the one rule for tables and diagrams: away from the caret the
rendering **replaces** its source. **Edit**, a double-click, or moving the caret in (arrow keys
included) shows the source with the rendering below it. While the mouse button is down no block
opens or closes, so a drag selects the text under the pointer. A block that shares its first or
last line with other text keeps its source. A rendering whose source is replaced as a whole is
dropped. A link in a rendered table never navigates the window: a project file opens in a tab,
a web address goes to the system browser.

### Right-click

The editor shows its own menu only in files that have the Blame toggle. There, the three
navigation actions are added on top when the pointer is on a name. Everywhere else the event
is not taken, so the system menu with Copy and Paste appears.

Dynamic reconfigurations use CodeMirror `Compartment`s so the editor doesn't need to be recreated.

### Format on save

⌘S in the editor (and, if switched on, focus leaving it) formats the file with
the project's own tool. Settings → Editor → Formatting holds the two triggers
and one switch per language (`auric.editor.format-*`). Rules worth keeping:

- **The formatter never decides whether the save happens.** `handleSave` writes
  the text as typed first, then asks `format_document` (`src-tauri/src/formatter/`).
  A missing tool, a syntax error or the 10 s timeout cost the formatting and one
  short toast (`formatOnSave.ts` says a missing tool once per language per
  session), never the save. The Rust command answers an outcome and never writes.
- **Installed tools, nothing bundled.** Project `node_modules/.bin/biome` (with a
  biome config) or `prettier` first, then the login shell's `prettier` (only where
  the project has a prettier config, or its defaults would rewrite a repository
  that never used it), `ruff` / `black`, `gofmt`, `rustfmt`, `shfmt`. JSON has a
  built-in re-indenter that copies every token verbatim. TS owns extension →
  language (`formatLanguages.ts`), Rust owns language → formatter.
- **Autosave never formats.** It fires 400 ms after typing; rewriting the line
  under the cursor is not a save.
- **Leaving the editor touches only files typed into since their last format.**
  The editor does not reload on outside changes, so writing an untouched buffer
  on blur would put stale text over an agent's edit.
- **A late result is dropped, never written.** If the tab was left or the buffer
  changed while the formatter ran, the formatting is lost and the text as typed
  stays saved.
- **Formatted text enters as an edit, not as a `content` prop.** A prop change is
  the whole-buffer swap for tab switches (undo reset, cursor at the top).
  `applyFormattedText` (`activeEditor.ts`) dispatches one undoable change, maps
  the cursor through it, and refuses when the buffer moved on while the
  formatter ran.

## Moving, selecting and comparing in the explorer

- **Row drags are mouse events, not HTML5 drag-and-drop.** Tauri's native drop
  handler (`dragDropEnabled`, default on, needed for Finder drops into
  terminals, video import and the canvas) takes every drag session over the
  webview on macOS: wry answers it itself and never hands it to WKWebView, so
  `dragover`/`drop` never fire in the page. `useTreeDrag.ts` therefore tracks
  the press on window listeners and hit-tests with `elementFromPoint`
  (`dropTarget.ts`: folder row = that folder, file row = its folder, empty
  pane = project root). Finder drops arrive as `onDragDropEvent` with absolute
  paths in physical pixels (`useExternalTreeDrop.ts`) and are **copied**.
- **One plan, one clash rule.** `src/lib/explorer/transferPlan.ts` decides what
  a drop does (never into itself, nothing for an item already in that folder,
  a folder once with its selected children); `useFileMutations.transferInto`
  asks Replace / Keep Both / Cancel per clash. Replace deletes first, so it is
  refused when the destination holds any item of the drop, compared without
  case (APFS is case-insensitive by default).
- **Selection** is `src/lib/explorer/treeSelection.ts` (Cmd toggles, Shift
  ranges from the anchor, Cmd+Shift adds a range; the order is kept, so
  "Compare Selected" reads the first two as left and right). Compare opens the
  normal `DiffViewer` on a `DiffSource` of kind `files` (Rust `diff_files`,
  read-only: no repo, no hunk actions). Real-app check:
  `pnpm test:e2e:tauri:file-tree`.

## Dating folders without walking them

The explorer marks a file created in the last five minutes, and marks any folder
that holds one anywhere beneath it. Answering that from the filesystem means
walking a folder's whole subtree on every directory read — on this repo that was
thousands of `stat` calls per watcher event.

`recent_creations.rs` maintains the answer instead of recomputing it. Opening a
project starts one seeding walk. That walk stamps "newest descendant-file birth
time" onto each directory and then drops the file path. After that, every
watcher event stamps the file's birth time onto each ancestor. A read costs one
lookup per child.

A directory read never walks. `read_directory` ignores `cachedFolderDatesOnly`
and, on a cache miss, returns the immediate entries with empty folder dates.
The only full walk is the one `watch_directory` starts. While that pass is
open, `newest_by_child` returns `None`. Callers show undated folders. They do
not start another walk. When the pass closes, Rust emits `folder-dates-ready`
and the explorer re-reads the loaded folders and the root from the cache.

Three things hold this together, and breaking any of them makes a folder's date
depend on who answered:

- **The seed and the test walk prune identically.** `visit_file_birth_times`
  (seeding) and `newest_file_created_at_by_child` (the walk `read_directory_impl`
  still uses in tests) share `skip_recent_walk_dir` and
  `should_filter_watcher_path`. `the_cache_dates_folders_exactly_as_the_walk_would`
  and `a_streamed_seed_dates_folders_exactly_as_the_walk_would` assert the cache
  matches that walk. Production `read_directory` does not call the walk.
- **A root counts as seeded only once its contents are in.** Marking it seeded
  before the walk finished would let a read conclude a folder holds nothing
  recent — wrong, and nothing would correct it. `None` during the pass means
  unknown, not empty.
- **The five-minute window is not in Rust.** The backend reports a timestamp;
  `src/lib/explorer/recentlyCreated.ts` owns what counts as recent. One
  definition, so the two sides cannot drift.

The deliberate imprecision: a cached timestamp only moves forward. Delete the
one young file in a folder and it keeps glowing for the rest of the window.
A listing that does not know a date does not clear one the tree already shows.
That is the price of not walking, and it was taken knowingly.

`read_directory` is asynchronous and runs the filesystem work on a blocking
worker. Opening, expanding and refreshing all use that shallow read. Git status
and the workspace file index still run beside the first root listing, so the
user can open files while dates are empty. `folder-dates-ready` then updates
only newer dates. Expanded children stay. The breadcrumbs `read-explorer-root`
and `read-explorer-folder-dates` measure the first listing and the cache reread.

## The project file list

`list_all_files` walks the whole project and returns every file path. Quick
Open, wiki links, the Mission Control spec list and `file_exists` evidence
read the result from the store (`allFilePaths`). Three rules keep that walk
from running the app:

- **It runs beside the tree refresh, never inside it.** A watcher flush
  re-reads the changed folders (one shallow read each) and asks for the list
  separately through `requestFileList` in `useTreeRefresh`. The explorer does
  not wait for the walk.
- **For file events it may cost a tenth of the time.**
  `createCostBoundedRunner` (`src/lib/ide/costBoundedRunner.ts`) rests nine
  times as long as the last walk took before the next one: unnoticeable at
  20 ms, about three minutes after a 20 s walk of a million files. Requests
  made meanwhile become one walk at the end of the rest. Opening a project and
  the Refresh button list at once; a newly opened project owes nothing for the
  previous one.
- **Evidence is checked again when a different list lands**
  (`recheckEvidenceAfterFileChange`), because the list now arrives after the
  sweep the file events start.

The walk leaves out VCS internals, `.auric`, dependency trees and tool caches
(`FILE_LIST_PRUNED_DIRS`, twin `PRUNED_DIRS` in `src/mcp/stationEvidence.ts`,
both pinned by `backendNames.fixtures.json`). Build output and reports stay
in, since a station may wait for `coverage/lcov.info`.

The cost of a walk still grows with the project. Folders with hundreds of
thousands of files want the index kept in the backend and queried, not
shipped; that is not built.
