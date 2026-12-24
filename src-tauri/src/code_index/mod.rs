//! Code navigation: follow a name to its declaration and to the places that
//! use it.
//!
//! Source text is read with tree-sitter, so this understands the structure of
//! code and not its types. A name is resolved in three steps: by the scopes
//! around it and the declarations in them, then by the import that brings it
//! into the file, then by its spelling. A member such as `total` in
//! `box.total` belongs to whatever `box` is at run time, and nothing here
//! knows that, so a member is always found by its spelling. What is found
//! that way is marked as a candidate.
//!
//! - `languages/` holds what is specific to a language. A `LanguageSpec` has
//!   the file extensions, the grammar, the two queries that mark declarations
//!   and scopes (`queries/<language>/declarations.scm`) and imports and
//!   exports (`imports.scm`), and an `ImportResolver`. What a language
//!   declares and what an import looks like is data in the query files. Where
//!   an import leads is code: the resolver.
//! - `FileSymbols` is what one file contains: every name in it, grouped by
//!   the declaration it resolves to (`scopes`), and the file's links to other
//!   files.
//! - `SymbolIndex` keeps, per project, which files declare, import and use
//!   which names (`.auric/code-index.db`). It is a cache and is rebuilt when
//!   it is missing, damaged or from another version. `file_record` says what
//!   is stored of a file.
//! - `Indexer` fills the index when a project opens and takes in the changes
//!   the file watcher reports. `open_projects` has one per open project, with
//!   the thread it works on.
//! - `Navigator` answers the editor's questions for the text it sends along
//!   (`source_text`), with the index for everything outside that text
//!   (`link_graph`). `atlas` puts its answers together as a map of one symbol.
//! - `commands` is the edge to the frontend, `answers` the types that cross
//!   it.
//!
//! A file uses only what stands below it: `commands`, `open_projects`,
//! `atlas`, `navigator`, `indexer`, then `link_graph`, `source_text`,
//! `file_record`, `source_files` and `index_status`, then `project`,
//! `file_symbols`, `scopes`, `languages`, and the two queries. `symbol_index`
//! knows nothing about languages, and `languages` nothing about the index.
//!
//! Markdown documents are in the index as well. A document declares nothing
//! and the editor does not navigate in it. It uses the names it writes in
//! inline code spans and imports the project files it links to, which is how
//! the Atlas finds the documents that mention a symbol.
//!
//! Inside the module positions are byte offsets, as tree-sitter reports them.
//! The editor counts UTF-16 units, so `Navigator` converts on the way in and
//! out and the frontend never sees a byte offset.

mod answers;
mod atlas;
pub mod commands;
mod declarations_query;
mod file_record;
mod file_symbols;
mod imports_query;
mod index_status;
mod indexer;
mod languages;
mod link_graph;
mod navigator;
pub mod open_projects;
mod project;
mod scopes;
mod source_files;
mod source_text;
mod symbol_index;
#[cfg(test)]
mod test_project;
#[cfg(test)]
mod test_sandbox;
mod text_index;

#[cfg(test)]
mod boundary_tests;
#[cfg(test)]
mod candidate_answers_tests;
#[cfg(test)]
mod containment_tests;
#[cfg(test)]
mod hostile_input_tests;
#[cfg(test)]
mod index_file_tests;
#[cfg(test)]
mod open_projects_field_tests;
#[cfg(test)]
mod qa_answers_tests;
#[cfg(test)]
mod qa_corpus_tests;
#[cfg(test)]
mod syntax_answers_tests;
