# Symbol navigation in the code editor

> Not built. Code navigation exists, on a different design (tree-sitter and a project index
> instead of language servers); see [code navigation](development/code-navigation.md).

This proposal covers the code navigation requests from the live review. The examples below use
Python, but the same editor actions should work in Rust, C, C++, TypeScript and JavaScript when the
workspace has a language server that can resolve the symbol.

## Editor behavior

| Action                                                    | Result                                                                                                                                         |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Place the caret on `substrings` or `kw1`                  | Highlight the declaration and occurrences of that binding. A different variable with the same spelling, a comment and a string stay unmarked.  |
| Hold Cmd over a resolvable identifier                     | Underline the identifier and show the link cursor. Releasing Cmd clears the affordance.                                                        |
| Cmd-click `_CATEGORY_MAP` or the imported `IndoorOutdoor` | Jump to its definition. Reuse an existing tab or open the target file in a new tab, select the identifier and bring it into view.              |
| Invoke **Go to Declaration** on an import                 | Resolve the underlying definition, such as `canton_code` in `domain/canton.py`. Show a location picker if the server returns multiple targets. |
| Invoke **Find Usages** on an import or a definition       | Show references with file, line and context, so the user can choose the desired call site.                                                     |

Offer both explicit commands in the code editor context menu and command palette. Cmd-click is
the direct path to a definition. The location picker handles ambiguity. Code outside the current
workspace, such as a definition in an installed dependency, can open from an existing readable
file URI. Server-specific virtual URIs are outside the first implementation. Unsupported files and
unresolved symbols remain editable. An explicit command can explain why it found no target, while
caret movement stays quiet.

## Architecture

Use the Language Server Protocol for the semantic operations. CodeMirror's current language packages
can identify the candidate token. Binding resolution belongs to a language server because imports,
aliases, shadowing and build configuration determine what that token means. The Markdown reference
extension continues to own document links, headings and entities. [LSP specification](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/),
[Markdown reference extension](../src/lib/editor/findReferencesExtension.ts).

```mermaid
flowchart LR
  Editor[CodeMirror] --> Nav[Symbol navigation actions]
  Nav --> IPC[Typed Tauri commands]
  IPC --> Session[Language server session]
  Session <-->|LSP over stdio| Server[Installed language server]
  Nav --> Tabs[Existing file tabs and search results]
```

Use CodeMirror's LSP client for protocol requests, capability negotiation and tracking document
versions. Connect one client to each session using its `Transport` interface. Adapt its workspace
file hooks to AuricIDE's tabs so switching tabs keeps unsaved files visible to the server. Use the
existing definition and reference requests and add the call to `textDocument/documentHighlight` in
the same client. [CodeMirror LSP client](https://codemirror.net/docs/ref/#lsp-client).

The CodeMirror extension owns caret and modifier state, marks, and the current request. On file
changes it uses the editor's existing language configuration and compartment lifecycle. It hands
resolved locations to the same file-opening and position-selection path used by
[Find in Files](../src/app/components/ide/FindInFilesModal.tsx), extending that path to accept a
range if needed. Map offsets from the active editor buffer. Keep URI and position conversion at the
LSP boundary. CodeMirror uses UTF-16 offsets, so negotiate UTF-16 for the first implementation and
exercise astral characters and CRLF in tests.

The Tauri layer owns a process session keyed by canonical analysis root and server. One manager
handles bounded stdio message framing and process lifetime. It exposes typed commands to open a
session for a registered server and close it, and a session-scoped channel for LSP messages. A
server definition supplies its executable, arguments, supported extensions and root selection.
Resolve locally installed tools through the same login-shell `PATH` lookup used by the
[formatter](../src-tauri/src/formatter/resolve.rs). Share session ownership across open documents
and release the process once its workspace closes.

| Language                  | First server                         | Analysis root and inputs                                                                                                                                                                                                                                    |
| ------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Python                    | `pyright-langserver --stdio`         | Use the applicable `pyrightconfig.json` or `pyproject.toml` and the Python environment configured for that project. Fall back to the containing repository. [Pyright installation](https://github.com/microsoft/pyright/blob/main/docs/installation.md)     |
| TypeScript and JavaScript | `typescript-language-server --stdio` | Use the containing repository and let the server select the applicable `tsconfig.json` or `jsconfig.json`. Share the session across TS and JS files. [TypeScript Language Server](https://github.com/typescript-language-server/typescript-language-server) |
| Rust                      | `rust-analyzer`                      | Resolve from the Cargo workspace containing the open file. Configure Cargo build scripts, proc macros and checking on save explicitly before enabling them. [rust-analyzer configuration](https://rust-analyzer.github.io/book/configuration.html)          |
| C and C++                 | `clangd`                             | Use the containing project and its compile database where available. Meaningful cross-file results depend on the actual include paths and build flags. [clangd setup](https://clangd.llvm.org/installation.html)                                            |

For a directory such as `customers`, use the source file's containing project as the analysis
root. Cache root resolution for the open file and invalidate it when relevant configuration or
workspace state changes. Keep each worktree's open documents and responses in its own session.
Start a process after opening a supported source tab, outside the file-open critical path. Use
asynchronous I/O, bound concurrent requests and drain stderr without storing source text. Release
sessions when their workspace closes, with a bounded `shutdown`/`exit` sequence and process
termination on timeout. A server crash clears its marks and offers a retry on the next explicit
navigation action.

## Requests and responsiveness

- Start with `textDocument/documentHighlight`, `textDocument/definition` and
  `textDocument/references`. Use `includeDeclaration: false` for usages. Respect the capabilities
  advertised at initialization and normalize both `Location` and `LocationLink` results.
- Send versioned `didOpen`, `didChange` and `didClose` for open source files, including edits that
  are still unsaved. Follow the negotiated text synchronization mode. Flush pending changes before
  any position-dependent request. The server owns project indexing.
- Debounce caret highlights by about 150 ms as a starting point. With Cmd held, request at most
  once per token per document version and reuse that result on click. Cancel superseded requests.
  Discard every response whose workspace, file, version or relevant caret/hover position has moved
  on. An explicit navigation action can wait for a cold server with a cancellable loading state.
- Start one server per analysis root only when needed. Trigger work from editor and workspace
  events. Verify that opening a source tab still works while the server is starting and that
  moving within an already resolved token sends no additional requests.

## Implementation and verification order

1. **Python end to end.** Use a small fixture with the bindings and import pattern from the review.
   A parameter named `substrings`, a shadowed name and text with the same spelling prove the
   highlights are semantic. A Cmd-click on `_CATEGORY_MAP` jumps in place. A Cmd-click on
   `IndoorOutdoor` opens the defining file. `canton_code` gives a definition and a list of usages.
2. **Lifecycle and failure cases.** Test the transport with a local deterministic server fixture.
   Cover header framing, shared sessions, open-buffer sync, cancellation, project switch, partial
   capabilities, missing binaries, crashes and multi-result responses. Exercise one real Python
   server over Tauri before extending the server registry.
3. **Additional languages.** Run the same journey against TS and JS in one configured project,
   Rust in a Cargo workspace, and C and C++ with a compile database. Include two repositories in
   a single workspace and a dirty file to catch root and document-version mix-ups. Report what
   dynamic JavaScript and incomplete build configuration leave unresolved in those fixtures.
4. **Responsiveness and accessibility.** In an already indexed project, measure warm caret-to-mark
   and click-to-target times, cancellation under repeated pointer movement, and request count.
   Compare editor input and Explorer readiness with navigation enabled and disabled under cold
   start. Verify definitions and usages are reachable by keyboard, including the location picker.
