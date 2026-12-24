//! The languages the index reads. `LanguageSpec` says what a language
//! consists of. Each file beside this one holds one language, or a family
//! that shares its syntax: the entry in the list, and the resolver that
//! knows where its imports lead.

mod ecma;
mod go;
mod import_resolver;
mod markdown;
mod python;
mod rust;

pub use import_resolver::ImportResolver;

use super::declarations_query::DeclarationsQuery;
use super::imports_query::ImportsQuery;
use std::ops::Range;
use std::path::Path;
use std::sync::OnceLock;
use tree_sitter::Language;

/// One language the index reads. A new language is a file in this folder
/// and an entry in `LANGUAGES`, with its grammar, its two query files and the
/// resolver that knows where its imports lead. A document format brings a function that reads its text
/// in place of the grammar and the queries.
pub struct LanguageSpec {
    pub name: &'static str,
    /// Lower case, without the dot.
    pub extensions: &'static [&'static str],
    /// The languages whose files use each other's names have one family: a
    /// name is looked up by its spelling among the files of the family and
    /// nowhere else. A language is a family of its own unless it says
    /// otherwise. `None` for a document, which declares nothing.
    family: Option<&'static str>,
    role: FileRole,
    reader: Reader,
    /// Makes the resolver for one project. Languages that look modules up the
    /// same way name the same function.
    resolver: fn(&Path) -> Box<dyn ImportResolver>,
    module_of_name: Option<ModuleOfName>,
    declarations: OnceLock<Result<DeclarationsQuery, String>>,
    imports: OnceLock<Result<ImportsQuery, String>>,
}

/// What the files of a language are to the navigation.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum FileRole {
    /// Declares names and uses them. The editor navigates in it.
    Code,
    /// Prose that names code and links to files. It declares nothing and the
    /// editor does not navigate in it; the index keeps what it mentions.
    Document,
}

/// How the text of a language is read.
enum Reader {
    /// With a tree-sitter grammar and the two query files.
    Grammar(Grammar),
    /// By a function of the language's own.
    Function(ReadText),
}

pub type ReadText = fn(&str) -> DocumentNames;

/// What a document says about code: the names it writes down as names of
/// code, and the link destinations that may lead to a file of the project.
/// Both in file order.
#[derive(Debug, Default, PartialEq)]
pub struct DocumentNames {
    pub names: Vec<Range<usize>>,
    pub links: Vec<Range<usize>>,
}

/// The source of the module a name would be if the module it is taken from
/// has a module of that name: `shapes.circle` for `circle` from `shapes`.
pub type ModuleOfName = fn(source: &str, name: &str) -> String;

struct Grammar {
    language: fn() -> Language,
    queries: QuerySources,
}

/// The text of a language's `declarations.scm` and `imports.scm`.
struct QuerySources {
    declarations: &'static str,
    imports: &'static str,
}

static LANGUAGES: [LanguageSpec; 8] = [
    ecma::typescript(),
    ecma::tsx(),
    ecma::javascript(),
    ecma::jsx(),
    python::spec(),
    rust::spec(),
    go::spec(),
    markdown::spec(),
];

impl LanguageSpec {
    const fn new(
        name: &'static str,
        extensions: &'static [&'static str],
        grammar: fn() -> Language,
        queries: QuerySources,
        resolver: fn(&Path) -> Box<dyn ImportResolver>,
    ) -> Self {
        let reader = Reader::Grammar(Grammar {
            language: grammar,
            queries,
        });
        let mut spec = Self::read_by(name, extensions, FileRole::Code, reader, resolver);
        spec.family = Some(name);
        spec
    }

    const fn document(
        name: &'static str,
        extensions: &'static [&'static str],
        read: ReadText,
        resolver: fn(&Path) -> Box<dyn ImportResolver>,
    ) -> Self {
        let reader = Reader::Function(read);
        Self::read_by(name, extensions, FileRole::Document, reader, resolver)
    }

    const fn read_by(
        name: &'static str,
        extensions: &'static [&'static str],
        role: FileRole,
        reader: Reader,
        resolver: fn(&Path) -> Box<dyn ImportResolver>,
    ) -> Self {
        Self {
            name,
            extensions,
            family: None,
            role,
            reader,
            resolver,
            module_of_name: None,
            declarations: OnceLock::new(),
            imports: OnceLock::new(),
        }
    }

    /// For a language whose files import from those of other languages and
    /// are imported by them: all of them name the same family.
    const fn in_family(mut self, family: &'static str) -> Self {
        self.family = Some(family);
        self
    }

    /// For a language where `from shapes import circle` may take a module:
    /// such an import is read as that module first, then as a name in
    /// `shapes`, and whichever leads to a file is the one that was meant.
    const fn reading_names_as_modules(mut self, module_of_name: ModuleOfName) -> Self {
        self.module_of_name = Some(module_of_name);
        self
    }

    pub fn all() -> &'static [LanguageSpec] {
        &LANGUAGES
    }

    /// The language of a file, chosen by its extension. `None` for a file type
    /// the index does not read.
    pub fn for_path(path: &str) -> Option<&'static LanguageSpec> {
        let extension = Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
        Self::all()
            .iter()
            .find(|spec| spec.extensions.contains(&extension.as_str()))
    }

    /// The language of a file when its files have this role.
    pub fn of_role(path: &str, role: FileRole) -> Option<&'static LanguageSpec> {
        Self::for_path(path).filter(|spec| spec.role() == role)
    }

    /// The extensions of the files the editor navigates in: code. It
    /// switches navigation on for each of them, keys included.
    pub fn navigable_extensions() -> Vec<&'static str> {
        Self::all()
            .iter()
            .filter(|spec| spec.role() == FileRole::Code)
            .flat_map(|spec| spec.extensions.iter().copied())
            .collect()
    }

    pub fn role(&self) -> FileRole {
        self.role
    }

    /// Whether the file at `path` can use a name of this language's files:
    /// it is of a language of the same family.
    pub fn is_family_of(&self, path: &str) -> bool {
        let other = Self::for_path(path).and_then(|spec| spec.family);
        other.is_some() && other == self.family
    }

    /// The function that reads the text, for a language without a grammar.
    pub(super) fn own_reader(&self) -> Option<ReadText> {
        match self.reader {
            Reader::Function(read) => Some(read),
            Reader::Grammar(_) => None,
        }
    }

    fn own_grammar(&self) -> Result<&Grammar, String> {
        match &self.reader {
            Reader::Grammar(grammar) => Ok(grammar),
            Reader::Function(_) => Err(format!("{} is read without a grammar", self.name)),
        }
    }

    pub(super) fn grammar(&self) -> Result<Language, String> {
        Ok((self.own_grammar()?.language)())
    }

    /// The compiled declarations query. It is compiled on first use and kept;
    /// an error here means the query file itself is wrong.
    pub(super) fn declarations(&self) -> Result<&DeclarationsQuery, String> {
        self.declarations
            .get_or_init(|| {
                let grammar = self.own_grammar()?;
                DeclarationsQuery::compile(&(grammar.language)(), grammar.queries.declarations)
                    .map_err(|error| format!("{} declarations query: {error}", self.name))
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    /// The compiled imports query, kept like the declarations query.
    pub(super) fn imports(&self) -> Result<&ImportsQuery, String> {
        self.imports
            .get_or_init(|| {
                let grammar = self.own_grammar()?;
                ImportsQuery::compile(&(grammar.language)(), grammar.queries.imports)
                    .map_err(|error| format!("{} imports query: {error}", self.name))
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    pub(super) fn module_of_name(&self) -> Option<ModuleOfName> {
        self.module_of_name
    }

    /// The resolver for this language's imports in one project.
    pub(super) fn resolver(&self, project_root: &Path) -> Box<dyn ImportResolver> {
        (self.resolver)(project_root)
    }
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
