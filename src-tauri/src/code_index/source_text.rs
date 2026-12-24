//! One parsed file with the editor's way of counting, and the reading of
//! other files from disk. Nothing else in the module reads a source file to
//! answer a question, and nothing here reads a file that is not the
//! project's: see `text_of`.

use super::answers::{CodeLocation, OffsetRange};
use super::file_symbols::{Binding, ByteRange, FileSymbols, Member};
use super::languages::{FileRole, LanguageSpec};
use super::project::Project;
use super::symbol_index::StoredDeclaration;
use super::text_index::TextIndex;
use crate::commands::fs_utils::SEARCH_LINE_TEXT_CAP;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;

/// A declaration with what it declares.
pub(super) struct Declared {
    pub(super) at: CodeLocation,
    /// `function`, `class`, `method`, … as the query file calls it.
    pub(super) kind: String,
    /// Empty for a file as a whole.
    pub(super) name: String,
}

/// The text of one file, parsed, with the means to speak UTF-16: the editor's
/// text of the open file, or another file as it is on disk.
pub(super) struct SourceText<'a> {
    path: &'a str,
    text: &'a str,
    spec: &'static LanguageSpec,
    index: TextIndex<'a>,
    symbols: Arc<FileSymbols>,
}

impl<'a> SourceText<'a> {
    /// A file as it is on disk, code or document. `None` for a file type no
    /// language covers.
    pub(super) fn read(path: &'a str, text: &'a str) -> Result<Option<Self>, String> {
        Self::with(LanguageSpec::for_path(path), path, text, |spec| {
            FileSymbols::parse(spec, text).map(Arc::new)
        })
    }

    /// The editor's text. It asks about the same text again and again, so
    /// the last one is kept. `None` for a document as well: it has no names
    /// to navigate.
    pub(super) fn open(path: &'a str, text: &'a str) -> Result<Option<Self>, String> {
        let code = LanguageSpec::of_role(path, FileRole::Code);
        Self::with(code, path, text, |spec| {
            FileSymbols::parse_shared(spec, text)
        })
    }

    fn with(
        spec: Option<&'static LanguageSpec>,
        path: &'a str,
        text: &'a str,
        parse: impl FnOnce(&'static LanguageSpec) -> Result<Arc<FileSymbols>, String>,
    ) -> Result<Option<Self>, String> {
        let Some(spec) = spec else {
            return Ok(None);
        };
        Ok(Some(Self {
            path,
            text,
            spec,
            index: TextIndex::new(text),
            symbols: parse(spec)?,
        }))
    }

    pub(super) fn path(&self) -> &'a str {
        self.path
    }

    pub(super) fn text(&self) -> &'a str {
        self.text
    }

    pub(super) fn spec(&self) -> &'static LanguageSpec {
        self.spec
    }

    pub(super) fn symbols(&self) -> &FileSymbols {
        &self.symbols
    }

    pub(super) fn binding_at(&self, utf16_offset: usize) -> Option<&Binding> {
        self.symbols
            .binding_at(self.index.byte_offset(utf16_offset)?)
    }

    pub(super) fn member_at(&self, utf16_offset: usize) -> Option<&Member> {
        self.symbols
            .member_at(self.index.byte_offset(utf16_offset)?)
    }

    pub(super) fn name(&self, range: &ByteRange) -> &'a str {
        &self.text[range.clone()]
    }

    /// The name at an offset as it is written, and whether it is a member
    /// there and nothing else.
    pub(super) fn name_at(&self, utf16_offset: usize) -> Option<(&'a str, bool)> {
        let offset = self.index.byte_offset(utf16_offset)?;
        let at_offset = |range: &ByteRange| range.start <= offset && offset <= range.end;
        if let Some(binding) = self.symbols.binding_at(offset) {
            let mut places = binding.declarations.iter().chain(&binding.references);
            let written = places.find(|range| at_offset(range))?;
            return Some((self.name(written), false));
        }
        let member = self.symbols.member_at(offset)?;
        Some((self.name(&member.range), true))
    }

    pub(super) fn offset_range(&self, range: &ByteRange) -> OffsetRange {
        OffsetRange {
            from: self.index.utf16_offset(range.start),
            to: self.index.utf16_offset(range.end),
        }
    }

    pub(super) fn location(&self, range: &ByteRange) -> CodeLocation {
        let position = self.index.position(range);
        CodeLocation {
            path: self.path.to_string(),
            line: position.line,
            column: position.column,
            length: position.length,
            line_text: cut(position.line_text),
            candidate: false,
        }
    }

    pub(super) fn locations(&self, ranges: &[ByteRange]) -> Vec<CodeLocation> {
        ranges.iter().map(|range| self.location(range)).collect()
    }

    pub(super) fn declared_at(&self, range: &ByteRange, kind: &str) -> Declared {
        Declared {
            at: self.location(range),
            kind: kind.to_string(),
            name: self.name(range).to_string(),
        }
    }

    /// The declarations of a name in this file.
    pub(super) fn declared_by(&self, binding: &Binding) -> Vec<Declared> {
        let declarations = binding.declarations.iter();
        declarations
            .map(|range| self.declared_at(range, &binding.kind))
            .collect()
    }

    /// The places that write a name nothing in the file declares. In a
    /// document these are its mentions of the name.
    pub(super) fn places_of_undeclared(&self, name: &str) -> Vec<CodeLocation> {
        let written = self.symbols.undeclared(self.text, name);
        written.map_or_else(Vec::new, |written| self.locations(&written.references))
    }

    /// The names this file imports from `source` under `local`. An import can
    /// stand in a function or a block, so there may be several.
    pub(super) fn imported<'b>(
        &'b self,
        local: &'b str,
        source: &'b str,
    ) -> impl Iterator<Item = &'b Binding> {
        let imports = self.symbols.imports().iter();
        imports
            .filter(move |import| import.source == source && self.name(&import.local) == local)
            .filter_map(|import| self.symbols.binding_at(import.local.start))
    }

    pub(super) fn members_named<'b>(&'b self, name: &'b str) -> impl Iterator<Item = &'b Member> {
        let members = self.symbols.members().iter();
        members.filter(move |member| self.name(&member.range) == name)
    }
}

fn cut(line_text: &str) -> String {
    line_text.chars().take(SEARCH_LINE_TEXT_CAP).collect()
}

/// What a file as a whole is called as a declaration.
const WHOLE_FILE_KIND: &str = "module";

/// The text of another file of the project as it is on disk, empty when the
/// file is gone or is no text. `None` for a path that leads out of the
/// project, whoever named it: an import, a row of the index or a link. Every
/// file that is read to answer a question is read here, so no answer shows a
/// line from outside the project or names a place there.
fn text_of(project: &Project, path: &str) -> Option<String> {
    let text = || std::fs::read_to_string(path).unwrap_or_default();
    project.holds(Path::new(path)).then(text)
}

/// The first line of a file: where "the file as a whole" is declared.
pub(super) fn top_of(project: &Project, path: &str) -> Option<Declared> {
    let text = text_of(project, path)?;
    let at = CodeLocation {
        path: path.to_string(),
        line: 1,
        column: 1,
        length: 0,
        line_text: cut(text.lines().next().unwrap_or_default()),
        candidate: false,
    };
    Some(Declared {
        at,
        kind: WHOLE_FILE_KIND.to_string(),
        name: String::new(),
    })
}

/// Stored declarations as places, each with the text of its line. A
/// declaration in the open file is looked up in the editor's text, because
/// the index knows the file as it was last saved. A row that names a file
/// outside the project is left out. `candidate` says how all of them were
/// found: by the spelling of the name alone, or not.
pub(super) fn locations(
    project: &Project,
    open: &SourceText,
    stored: Vec<StoredDeclaration>,
    candidate: bool,
) -> Vec<Declared> {
    let mut texts: BTreeMap<String, Option<String>> = BTreeMap::new();
    let mut found = Vec::new();
    for StoredDeclaration { path, declaration } in stored {
        if path == open.path {
            let top_level = open.symbols.top_level().iter();
            let named = top_level.filter(|here| open.name(&here.range) == declaration.name);
            found.extend(named.map(|here| {
                let mut declared = open.declared_at(&here.range, &here.kind);
                declared.at.candidate = candidate;
                declared
            }));
            continue;
        }
        let text = texts
            .entry(path.clone())
            .or_insert_with(|| text_of(project, &path));
        let Some(text) = text else {
            continue;
        };
        let line_text = text.lines().nth(declaration.line.saturating_sub(1));
        let at = CodeLocation {
            path,
            line: declaration.line,
            column: declaration.column,
            length: declaration.name.encode_utf16().count(),
            line_text: cut(line_text.unwrap_or_default()),
            candidate,
        };
        found.push(Declared {
            at,
            kind: declaration.kind,
            name: declaration.name,
        });
    }
    found
}

/// Reads and parses files of the project from disk on several threads and
/// collects what `find` returns for each. A file that is gone, cannot be read
/// or is not the project's is left out.
pub(super) fn read_each<T: Sync>(
    project: &Project,
    files: Vec<(String, T)>,
    find: impl Fn(&SourceText, &T) -> Vec<CodeLocation> + Sync,
) -> Vec<CodeLocation> {
    let read = |(path, wanted): &(String, T)| -> Vec<CodeLocation> {
        let Some(text) = text_of(project, path) else {
            return Vec::new();
        };
        match SourceText::read(path, &text) {
            Ok(Some(file)) => find(&file, wanted),
            _ => Vec::new(),
        }
    };
    let workers = std::thread::available_parallelism().map_or(2, |cores| cores.get());
    let share = files.len().div_ceil(workers.clamp(1, 8)).max(1);
    let read = &read;
    std::thread::scope(|scope| {
        let threads: Vec<_> = files
            .chunks(share)
            .map(|chunk| scope.spawn(move || chunk.iter().flat_map(read).collect::<Vec<_>>()))
            .collect();
        threads
            .into_iter()
            .flat_map(|thread| thread.join().unwrap_or_default())
            .collect()
    })
}

#[cfg(test)]
#[path = "source_text_tests.rs"]
mod tests;
