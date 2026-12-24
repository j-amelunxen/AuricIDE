# Code navigation and Auric Atlas

[Developer guide index](README.md) · [Documentation index](../README.md)

Follow a name in the editor to its declaration and to the places that use it, in
TypeScript, JavaScript, Python, Rust and Go. Source files are read with
tree-sitter. The navigation knows the structure of code, not its types.

## What the user gets

| Feature           | How to reach it                                        | What happens                                                                                                                            |
| ----------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Occurrence marks  | Rest the caret on a name                               | Every place in the file that means the same name is marked, the declaration more strongly                                               |
| Target underline  | Hold Cmd or Ctrl over a name                           | The name is underlined when there is a declaration to go to                                                                             |
| Press menu        | Cmd/Ctrl-press on a name                               | A menu offers **Go to Declaration**, **Find Usages** and **Show in Auric Atlas**                                                        |
| Go to Declaration | `F12`, **View > Go to Declaration**, command palette   | One result: the file opens and the name is selected. Several or none: the results dialog                                                |
| Find Usages       | `Shift-F12`, `Alt-F7`, **View > Find Usages**, palette | The results dialog, grouped by file, with a text filter                                                                                 |
| Right-click       | Files with the Blame toggle                            | The editor's own menu, with the three actions above Blame when the pointer is on a name. Elsewhere the right-click is the system's menu |
| Auric Atlas       | **View > Toggle Auric Atlas**, palette, **Show in…**   | A map beside the editor, see [Auric Atlas](#auric-atlas)                                                                                |
| Scan progress     | Status bar                                             | "Indexing code 120 / 480" while the project is scanned                                                                                  |

On macOS only Cmd is the modifier, because Ctrl with the primary button opens
the context menu there.

In a code file these keys belong to code navigation. In every other file
`Shift-F12` and `Alt-F7` stay **Find All References** of the Markdown editor.

## Terms

| Term        | Meaning                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------ |
| Occurrences | The places **in the open file** that mean the same name                                    |
| Usages      | The places **in the project** that use a symbol, the declaration and import lines left out |
| Mentions    | The places **in Markdown documents** that write the name as code                           |
| Candidates  | Places **found by name only**. The list marks them "by name"                               |

## How a name is resolved

```mermaid
flowchart TD
    Q["Name at the caret"] --> M{"Member?<br/>total in box.total"}
    M -->|no| S{"Declared in an<br/>enclosing scope?"}
    S -->|"yes, not an import"| L["The local declaration"]
    S -->|"it is an import"| I{"Does the import lead<br/>to a project file?"}
    I -->|yes| F["Follow the export chain<br/>to the declaring file"]
    I -->|no| N["By name: candidates"]
    S -->|"not declared here"| P["Package mates (Go),<br/>else by name: candidates"]
    M -->|yes| W{"Behind an imported module<br/>or a path such as a::b?"}
    W -->|yes| F
    W -->|no| N
```

1. **Local scope.** The query files mark scopes and declarations, so shadowing
   works. Comments and strings are not names.
2. **Import.** The language's resolver says which project file an import means.
   Re-exports are followed to the file that declares the name.
3. **By name.** Where neither can tell, declarations with the same spelling are
   offered as candidates. This is the normal case for members: nothing knows
   what `box` is at run time.

A lookup by name stays inside one **language family**: TypeScript and JavaScript
are one family; Python, Rust and Go are each their own. A Rust function is no
candidate for a name in a TypeScript file. The family is a property of the
language's entry (`LanguageSpec`), and documents have none.

Usages of a top-level name are collected from the open file (as the editor has
it, unsaved edits included) and from the files that import it (as they are on
disk). A local variable never leaves its file. Two kinds of files are listed as
candidates when they use the name:

- a file that takes in every name of a file that has it (`use shapes::*`,
  `from shapes import *`), because nothing in the file says which names it took;
- a file of the same family that imports the name from a source that leads to
  no project file, such as a workspace package named in a manifest. A default
  import counts only when it is called like the symbol.

Usages of a member are found by spelling, in up to 200 files of its language
family, and only when the project declares a member of that name, so that `map`
or `length` do not list the whole project. A key of an object literal
(`{ total: 1 }`) and the short form (`{ total }`) are uses of the member
`total` by name. The short form is also a use of the variable, for sure.

Without an open project the answers stay inside the file. An unsupported file
type gives an empty answer, never an error.

## Parts and dependencies

```mermaid
flowchart TD
    subgraph Frontend["Frontend (src/)"]
        Editor["MarkdownEditor<br/>useEditorCodeNavigation · useAtlasMap"]
        Ext["lib/editor/codeNavigationExtension"]
        UI["SymbolResultsModal · LocationList<br/>AtlasPanel · CodeIndexIndicator"]
        Logic["lib/codeNavigation<br/>types, presentation, map layout"]
        Hook["lib/hooks/useCodeIndex"]
        IPC["lib/tauri/codeNavigation"]
        Editor --> Ext
        Editor --> UI
        UI --> Logic
        Ext --> IPC
        Hook --> IPC
    end

    subgraph Backend["Rust (src-tauri/src/code_index/)"]
        Cmd["commands"]
        Open["open_projects"]
        Nav["navigator · atlas"]
        Idx["indexer"]
        Mid["link_graph · source_text · file_record"]
        Core["project · file_symbols · scopes"]
        Lang["languages/ + queries/"]
        Db["symbol_index (SQLite)"]
        Cmd --> Open
        Cmd --> Nav
        Open --> Idx
        Nav --> Mid
        Idx --> Mid
        Nav --> Core
        Idx --> Core
        Mid --> Db
        Core --> Db
        Core --> Lang
    end

    IPC -->|invoke / event| Cmd
    Watch["file watcher"] -->|changed paths| Cmd
```

The extension knows neither React nor the store. It gets what it needs through a
`CodeNavigationHost` that the editor hook provides.

### Backend files

| File                                        | Responsibility                                               |
| ------------------------------------------- | ------------------------------------------------------------ |
| `commands.rs`                               | Tauri commands and the status event                          |
| `open_projects.rs`                          | The open projects and the worker thread of each              |
| `navigator.rs`                              | Answers the editor's questions; resolves a name across files |
| `atlas.rs`                                  | Puts declarations, usages and mentions together as a map     |
| `answers.rs`                                | The types that cross to the frontend                         |
| `source_text.rs`                            | One parsed file with editor positions; reads other files     |
| `link_graph.rs`                             | Follows exports and importers through the index              |
| `project.rs`                                | Root, resolvers and reading connection of one project        |
| `indexer.rs`                                | Scan, changed files, resolving links again                   |
| `index_status.rs`                           | Progress of a scan and how often it is reported              |
| `source_files.rs`                           | Which files of a project are indexed                         |
| `file_record.rs`                            | What the index stores of a file, links included              |
| `symbol_index.rs`                           | The SQLite file; all SQL is here                             |
| `file_symbols.rs`                           | What one file contains; keeps the last parsed text           |
| `scopes.rs`                                 | Which declaration a name means inside a file                 |
| `declarations_query.rs`, `imports_query.rs` | Compile, check and run the query files                       |
| `text_index.rs`                             | Bytes to UTF-16 units and lines                              |
| `languages/mod.rs`                          | `LanguageSpec`, `FileRole` and the list of languages         |
| `languages/import_resolver.rs`              | The `ImportResolver` trait                                   |
| `languages/{ecma,python,rust,go}.rs`        | One language or family each: entry and resolver              |
| `languages/markdown.rs`                     | The document scanner, its entry and link resolver            |

A file uses only what stands below it in the diagram. `symbol_index` knows
nothing about languages, and `languages/` knows nothing about the index. Inside
the module positions are byte offsets. They are converted to UTF-16 units at the
edge, so the frontend never sees a byte offset.

## The index

`<project>/.auric/code-index.db` is a SQLite file in WAL mode. It is a cache:
nothing in it is the only copy of anything.

| Table          | One row per                        | Holds                                                             |
| -------------- | ---------------------------------- | ----------------------------------------------------------------- |
| `files`        | indexed file                       | path, language, modification time, size                           |
| `declarations` | top-level declaration or member    | name, kind, line, column, exported, member                        |
| `imports`      | link between files, and per target | local, imported and exported name, source as written, target file |
| `used_names`   | name used in a file                | file and name                                                     |

Not stored: file contents, local variables, and the positions of uses. The index
says which files to look at; those files are parsed when the question is asked.
An import of every name of a file (`use shapes::*`) is a row in `imports` with
the imported name `*` and no local name.

The index is built again when the file is missing, damaged, or has another
schema version (`SCHEMA_VERSION` in `symbol_index.rs`). Only a damaged file is
deleted; one of another version is emptied where it lies, because another
running instance of the app may have it open. A file that is busy is waited for
and never replaced.

Unchanged source files are read again only when the index is built again, so
the version must be raised whenever a table changes or a file would be stored
differently. A test hashes every file under
`queries/` and compares it with `QUERY_FILES_HASH`, next to the version. When it
fails, decide about the version, then update the hash. The Markdown scanner is
code, so the test does not see changes to it.

## Staying inside the project

Opening a project must not make files outside it readable through navigation.
Nothing outside the opened project is read into the index, stored in it, or
returned as a place or a line of text, whatever an import, a `#[path]`
attribute, a symlink, a stored row or a watcher event says.

The rule is `Project::holds` (`project.rs`): a path belongs to the project when
it is spelled below the root the project was opened with, **and** its real path,
with every link followed, lies below the real root. It is applied at the three
places a path can come in:

| Where                                   | What passes through it                                    |
| --------------------------------------- | --------------------------------------------------------- |
| `Project::resolve`, `shares_names_with` | Every answer of an `ImportResolver`                       |
| `source_files_at` (`source_files.rs`)   | Every path the file watcher reports                       |
| `text_of` (`source_text.rs`)            | Every file read for an answer, rows of the index included |

The scan itself does not follow symlinks. The open file may lie outside the
project; it is then answered from its own text, and no other file is read for
it. An index is not opened when `.auric`, the index file or its `-wal` or `-shm`
file is a link.

A new resolver or a new way to read a file has to go through these places. The
tests are in `containment_tests.rs`.

A project opened through a symlink, or in another letter case than the disk
has, still takes in changes: watcher paths are compared by real path, and the
answers keep the spelling the project was opened with, because the window
compares that string exactly.

## Keeping the index current

```mermaid
sequenceDiagram
    participant UI as useCodeIndex
    participant C as commands
    participant W as worker thread
    participant DB as code-index.db
    UI->>C: code_index_open(projectRoot)
    C->>W: Scan
    W->>DB: forget deleted files, read new and changed ones
    W-->>UI: code-index-status (scanning, ready)
    Note over C,W: file watcher batch
    C->>W: Changes(paths)
    W->>DB: update the changed files, resolve links again
```

- A scan compares modification time and size with the stored values and parses
  only what differs, on up to 8 threads.
- Each open project has one worker thread, so scans and changes run one after
  the other. Questions use a second connection and are answered during a scan.
- The watcher hands every batch it emits as `file-events` to the index too.
- A change to `tsconfig*.json`, `jsconfig*.json`, `go.mod` or `Cargo.toml` can
  change where imports lead, so the links are resolved again.
- An index stays open for the life of the app, but the watcher follows only the
  project that is shown. Opening a project again therefore scans it again.
- A project whose index cannot be opened is not an error: answers stay inside
  the open file.

Answers given while a scan runs can be incomplete. The results dialog and the
Atlas say so. A map made during a scan is asked for again when the scan ends,
unless it is pinned.

## Commands and event

Offsets are UTF-16 code units into `text`, the editor's current text. Lines and
columns are one-based; columns and lengths count UTF-16 units.

| Command             | Arguments                         | Returns                                                                    |
| ------------------- | --------------------------------- | -------------------------------------------------------------------------- |
| `code_languages`    | none                              | `string[]`: extensions that can be navigated, without the dot              |
| `code_occurrences`  | `path, text, offset`              | `{ ranges: {from,to}[], declaration: {from,to} \| null } \| null`          |
| `code_declarations` | `projectRoot, path, text, offset` | `CodeLocation[]`                                                           |
| `code_usages`       | `projectRoot, path, text, offset` | `{ locations: CodeLocation[], truncated?: true }`, sorted by path and line |
| `code_atlas`        | `projectRoot, path, text, offset` | `AtlasView \| null`                                                        |
| `code_index_open`   | `projectRoot`                     | nothing; starts a scan                                                     |
| `code_index_status` | `projectRoot`                     | `{ projectRoot, state: "idle" \| "scanning" \| "ready", indexed, total }`  |

```ts
interface CodeLocation {
  path: string;
  line: number;
  column: number;
  length: number;
  lineText: string;
  candidate?: true; // found by name only; left out otherwise
}

interface AtlasView {
  symbol: { name: string; kind: string };
  declaration: CodeLocation | null; // null when only candidates exist, or nothing
  usedBy: { path: string; locations: CodeLocation[] }[];
  mentions: { path: string; locations: CodeLocation[] }[];
  truncated?: true; // the lookup by name stopped at its file limit; left out otherwise
}
```

`truncated` means the same in `code_usages` and in `AtlasView`: a list of files
that was looked through by spelling was cut at 200. In `AtlasView` this covers
the using files and the documents that mention the name. In the window it
travels with the list (`SymbolResults.truncated`), and the results dialog and
the Atlas turn it into one line: "The search by name stopped at its file limit.
It may be incomplete." The line comes from `incompleteNote`
(`presentSymbolResults.ts`), which also writes the note for an answer from
during a scan and joins the two into one sentence when both hold. The full list
of usages opened from a map's "and N more files" keeps the mark of its map.

`projectRoot` may be `null`: the answers then stay inside the file. The event
`code-index-status` carries the same shape as `code_index_status`, at most every
250 ms during a scan. The window ignores events whose `projectRoot` is not the
open project.

The examples both sides test against are in
`src/lib/codeNavigation/contract.fixtures.json` (**change the fixture first**).
The event name is pinned in `src/lib/tauri/backendNames.fixtures.json`.

## Adding a language

1. Add the grammar crate to `src-tauri/Cargo.toml`.
2. Write `src-tauri/src/code_index/queries/<language>/declarations.scm` (scopes,
   declarations, references, members) and `imports.scm` (links and exports). The
   captures and settings are documented at the top of the two files in
   `queries/ecma/`. An unknown capture or setting fails a test.
3. Create `src-tauri/src/code_index/languages/<language>.rs` with:
   - a `pub(super) const fn spec() -> LanguageSpec` (`LanguageSpec::new` with
     name, lower-case extensions, grammar, the two query sources and a resolver
     factory);
   - an `ImportResolver`: `resolve` returns the project files an import means,
     or nothing. Override `shares_names_with` if files know each other's names
     without an import, and `file_changed` if a configuration file says where
     imports lead.
4. If `from a import b` can name a module, add
   `.reading_names_as_modules(…)` to the spec. A language is a family of its
   own; if its files share names with another language's, as TypeScript and
   JavaScript do, give both the same `.in_family(…)`.
5. In `languages/mod.rs`, declare the module, add the entry to `LANGUAGES` and
   raise the length of the array.
6. Add the extensions to the expected lists in `languages/tests.rs` and
   `commands_tests.rs`.
7. Add a small project under `code_index/fixtures/<language>/` and tests for the
   resolver and for declarations and usages across files.
8. Update `QUERY_FILES_HASH`. A new language adds files an old index has never
   seen, so `SCHEMA_VERSION` only changes if you also changed what is stored for
   an existing language.
9. Add syntax highlighting in `getLanguageExtension`
   (`src/lib/editor/setup.ts`).

Shared code never checks for a language by name. The frontend switches
navigation on for whatever `code_languages` lists.

## Markdown documents and mentions

Documents (`.md`, `.mdx`, `.markdown`) are indexed with the role `Document`. They
declare nothing, the editor does not navigate in them, and they never count as
usages.

A **mention** is an inline code span that is one reference and nothing else:

| Span                                  | Names        |
| ------------------------------------- | ------------ |
| `StatusIcon`, `StatusIcon()`          | `StatusIcon` |
| `module::StatusIcon`, `ui.StatusIcon` | `StatusIcon` |
| `ui/StatusIcon.tsx`, `StatusIcon.tsx` | `StatusIcon` |

Prose, fenced code blocks and spans with a space in them name nothing. Indented
code blocks are read as prose. `<Name>` and `Vec<Name>` name nothing.

Inline links and reference definitions that point to a project file are stored
as links. A document that writes the name and also links to the declaring file
comes first in the list.

## Auric Atlas

A map of one symbol, beside the editor of a code file:

```mermaid
flowchart LR
    A["Files that use it<br/>(the open one marked)"] --> D["File that declares it"]
    B["Markdown documents<br/>that mention it"] --> D
```

- **Follows the caret.** When the caret rests on another name, the map changes.
  A map asked for with **Show in Auric Atlas** stays until the caret moves.
- **Pin** keeps the map while you walk through its files. **Close** hides the
  panel. A closed panel that is not pinned forgets its map.
- **Click** a box to jump to its first place; several places are also listed.
  With the keyboard, Enter or Space opens the list without jumping.
- **Limits:** 8 code file boxes and 3 document boxes. "and N more files" opens
  the full list in the results dialog. The open file is never cut.
- Files keep the order of the answer (by path), so boxes do not move while you
  walk between them.
- A narrow panel draws one column. The Atlas and the Markdown preview share one
  split and one stored width; when the editor would get less than 240 px, the
  side is left out until there is room.

## Limits

- Files over 1 MiB are not indexed, and nothing is asked about an editor text
  over 1 MiB.
- Skipped folders: VCS internals, `.auric`, dependency trees, tool caches and
  build output (`source_files.rs`). `.gitignore` is not read.
- Lookup by name reads at most 200 files. A list or a map that was cut there
  says so above its places. The results dialog draws at most 500 rows and counts
  the rest below them ("and N more found"); its filter searches all of them. The
  first line is about what was searched, the second about what is drawn.
- Packages installed outside the project (npm, PyPI, crates, Go modules) are not
  followed.
- The text of a Rust macro call is read by rules, without knowing the macro: a
  name behind `.` or `::` is a member, a name before `:` is a field, `|a, b|`
  opens a closure, and a name in the braces of a string directly in the call
  (`"{total}"`, `{total:?}`, not `{{total}}`) is a use of that name. A string
  that is no format string but holds such braces is read the same way.

| Language               | Resolved                                                                                                                                                                                                                                                                                                                | By name only                                                                                          | Left out                                                                                                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript, JavaScript | Scopes, with a type and a value of one name kept apart; relative imports, `index` files, `baseUrl` and `paths` of `tsconfig`/`jsconfig`, also through `extends` and `references`; re-exports; `require` and `module.exports`; `import()` that is awaited, read in `.then` or wrapped in `lazy`, `dynamic` or `loadable` | Members, private `#names`, parameter properties, object keys; names imported from outside the project | Members that only an object literal declares; uses through `export * as ns`; an `import()` whose promise is kept in a variable                                   |
| Python                 | All scopes; relative imports; absolute imports from the project root and from every folder that packages lie in, `__init__.py`; names passed on by a package; dotted paths such as `a.b.c.total()`                                                                                                                      | Attributes and methods; names from `from x import *`                                                  | `match` patterns; namespace packages; defaults are read in the function's scope                                                                                  |
| Rust                   | Scopes and shadowing; `use`, `mod`, `#[path]`, `crate`/`self`/`super`, `pub use`; `crate` from the library and from the program of a crate; paths written in code and in macro calls; names in the braces of a format string                                                                                            | Methods, fields, variants, names from a glob `use`                                                    | Items in inline modules as import targets; paths headed by an imported module or by a name from a glob `use`; `src/bin`; an `if let` name is also seen in `else` |
| Go                     | Package scope across a folder; `:=`; imports through `go.mod`; keys of a map literal are variables, not fields                                                                                                                                                                                                          | Methods and fields                                                                                    | Standard library; dot imports; `package x_test`; import paths ending in `/vN`; a map type declared in another file of the package                                |

## Performance

Measured on this repository on 2026-12-24, release build:

| Operation                                                 | Time       |
| --------------------------------------------------------- | ---------- |
| First scan, 2874 files (362 documents), 20 MB index       | 0.8 s      |
| Scan with nothing changed                                 | 14 ms      |
| Usages of a widely used component (466 places, 182 files) | 35 ms      |
| Atlas of the same component                               | 35 ms      |
| Usages of a Rust struct (158 places, 31 files)            | 72 ms      |
| Declaration from a use                                    | 0.2 ms     |
| Update after one changed file (80 / 3396 lines)           | 0.3 / 2 ms |

Over about 2,200 questions asked of this repository, the slowest usages answer
took 0.2 s: a field or a method that 200 files write.

Under heavy load (several builds running) the same first scan took 1.8 s. A file of
3,100 lines takes about 25 ms to parse; the last parsed text is kept, so follow-up
questions about it do not parse again.

Repeat the measurement from `src-tauri/`:

```bash
cargo test --release --lib code_index::navigator::measurements -- --ignored --nocapture
```

## Tests

| Layer    | Where                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------- |
| Rust     | `src-tauri/src/code_index/*_tests.rs`, `languages/*tests.rs`, sample projects in `code_index/fixtures/` |
| Contract | `src/lib/codeNavigation/contract.fixtures.json`, read by Rust and TypeScript                            |
| Frontend | `*.test.ts(x)` beside the sources                                                                       |
| Browser  | `e2e/code-navigation.spec.ts`, `e2e/code-navigation-editor.spec.ts`, `e2e/markdown-editor.spec.ts`      |

The browser specs run against a fake backend that answers each command from the
spec file. They test the editor and the panels, not the Rust side.
