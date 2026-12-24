//! What one file contains: every name in it with the declaration it means,
//! its members, and its imports and exports. The text that was parsed last is
//! kept, so the editor's questions about one text parse it once.

use super::declarations_query::Captures;
use super::imports_query::{Export, ExportOrigin, Import, Links, DEFAULT_EXPORT, WHOLE_FILE};
use super::languages::{DocumentNames, LanguageSpec, ModuleOfName};
use super::scopes::bind;
pub use super::scopes::{Binding, TopLevel};
use std::collections::hash_map::DefaultHasher;
use std::collections::{BTreeSet, HashMap};
use std::hash::{Hash, Hasher};
use std::ops::Range;
use std::sync::{Arc, Mutex};
use tree_sitter::Parser;

pub type ByteRange = Range<usize>;

/// A name that belongs to an object: `send` in `client.send()`, or a method,
/// field or enum member where it is declared.
#[derive(Debug, PartialEq)]
pub struct Member {
    pub range: ByteRange,
    /// `method`, `field`, … when it is declared here, `None` for a use.
    pub declared_as: Option<String>,
    /// The name in front of the dot, when it is a plain name.
    pub object: Option<ByteRange>,
    /// What stands in front of the member when that is a path an import
    /// could be written with: `crate::shapes` in `crate::shapes::SIDES`.
    pub path: Option<ByteRange>,
}

/// The text that was read last, by its hash and language. The editor asks
/// several questions about one text, and a file it asked about is read once
/// more for the index when it is saved.
static READ_LAST: Mutex<Option<(u64, &'static str, Arc<FileSymbols>)>> = Mutex::new(None);

/// The names in one file, grouped by what they resolve to, and the file's
/// links to other files.
pub struct FileSymbols {
    bindings: Vec<Binding>,
    /// Every name in the file in file order, with the index of its binding.
    names: Vec<(ByteRange, usize)>,
    /// By binding: declared at the top of the file, or not in the file at all.
    reachable: Vec<bool>,
    /// In file order.
    top_level: Vec<TopLevel>,
    /// In file order.
    members: Vec<Member>,
    imports: Vec<Import>,
    /// The sources the file takes every name of without naming one.
    taken_whole: Vec<String>,
    exports: Vec<Export>,
}

impl FileSymbols {
    /// Like `parse`, without reading the same text twice in a row.
    pub fn parse_shared(spec: &'static LanguageSpec, text: &str) -> Result<Arc<Self>, String> {
        let mut hasher = DefaultHasher::new();
        text.hash(&mut hasher);
        let key = (hasher.finish(), spec.name);
        if let Some((hash, language, symbols)) = &*READ_LAST.lock().unwrap() {
            if (*hash, *language) == key {
                return Ok(symbols.clone());
            }
        }
        let symbols = Arc::new(Self::parse(spec, text)?);
        *READ_LAST.lock().unwrap() = Some((key.0, key.1, symbols.clone()));
        Ok(symbols)
    }

    pub fn parse(spec: &LanguageSpec, text: &str) -> Result<Self, String> {
        if let Some(read) = spec.own_reader() {
            return Ok(Self::of_document(text, read(text)));
        }
        let query = spec.declarations()?;
        let mut parser = Parser::new();
        parser
            .set_language(&spec.grammar()?)
            .map_err(|error| format!("{}: {error}", spec.name))?;
        let tree = parser
            .parse(text, None)
            .ok_or_else(|| format!("{}: the parser returned no tree", spec.name))?;
        let root = tree.root_node();
        let mut symbols = Self::resolve(text, query.run(root, text));
        symbols.link(text, spec.imports()?.run(root, text), spec.module_of_name());
        Ok(symbols)
    }

    /// A document in the terms of a code file. It declares nothing: a name in
    /// a code span is a use of a name from outside the file, and a link takes
    /// the file it leads to as a whole.
    fn of_document(text: &str, found: DocumentNames) -> Self {
        let mut bindings: Vec<Binding> = Vec::new();
        let mut by_name: HashMap<&str, usize> = HashMap::new();
        let mut names = Vec::with_capacity(found.names.len());
        for range in found.names {
            let binding = *by_name.entry(&text[range.clone()]).or_insert_with(|| {
                bindings.push(Binding::default());
                bindings.len() - 1
            });
            bindings[binding].references.push(range.clone());
            names.push((range, binding));
        }
        let link = |destination: ByteRange| Import {
            source: text[destination.clone()].to_string(),
            name: WHOLE_FILE.to_string(),
            local: destination,
        };
        Self {
            reachable: vec![true; bindings.len()],
            bindings,
            names,
            top_level: Vec::new(),
            members: Vec::new(),
            imports: found.links.into_iter().map(link).collect(),
            taken_whole: Vec::new(),
            exports: Vec::new(),
        }
    }

    fn resolve(text: &str, mut captures: Captures) -> Self {
        let bound = bind(text, &mut captures);
        let mut members: Vec<Member> = captures
            .members
            .into_iter()
            .map(|member| Member {
                range: member.range,
                declared_as: member.declared_as.map(str::to_string),
                object: member.object,
                path: member.path,
            })
            .collect();
        members.sort_by_key(|member| member.range.start);
        Self {
            bindings: bound.bindings,
            names: bound.places,
            reachable: bound.reachable,
            top_level: bound.top_level,
            members,
            imports: Vec::new(),
            taken_whole: Vec::new(),
            exports: Vec::new(),
        }
    }

    /// Adds what the imports query found: where names come from and which
    /// ones the file gives out.
    fn link(&mut self, text: &str, links: Links, module_of_name: Option<ModuleOfName>) {
        self.imports = links.imports;
        self.taken_whole = links.taken_whole;
        self.exports = links.exports;

        // Where a name taken from a module may be a module itself, the import
        // is read both ways, the module first: whichever leads to a file is
        // the one that was meant.
        if let Some(module_of_name) = module_of_name {
            let named =
                |import: &&Import| import.name != WHOLE_FILE && import.name != DEFAULT_EXPORT;
            let as_modules: Vec<Import> = self
                .imports
                .iter()
                .filter(named)
                .map(|import| Import {
                    source: module_of_name(&import.source, &import.name),
                    name: WHOLE_FILE.to_string(),
                    local: import.local.clone(),
                })
                .collect();
            let as_written = std::mem::replace(&mut self.imports, as_modules);
            self.imports.extend(as_written);
        }
        self.imports.sort_by_key(|import| import.local.start);

        // A default export is captured as an exported declaration too; what
        // names the export wins.
        let mut statements: HashMap<ByteRange, Option<String>> = HashMap::new();
        for (statement, exported_as) in links.exported_declarations {
            let known = statements.entry(statement).or_default();
            *known = known.take().or(exported_as);
        }
        let mut statements: Vec<(ByteRange, Option<String>)> = statements.into_iter().collect();
        statements
            .sort_by_key(|(statement, _)| (statement.start, std::cmp::Reverse(statement.end)));
        self.top_level.sort_by_key(|declared| declared.range.start);
        // Statements and declarations are both walked once, in file order.
        // The statements are nodes of one syntax tree, so two of them lie
        // apart or one in the other, and those around a declaration are the
        // ones that are still open when the walk comes to it.
        let mut open: Vec<usize> = Vec::new();
        let mut next = 0;
        for declared in &mut self.top_level {
            let name = &declared.range;
            while let Some((statement, _)) =
                statements.get(next).filter(|(s, _)| s.start <= name.start)
            {
                while open
                    .last()
                    .is_some_and(|outer| statements[*outer].0.end <= statement.start)
                {
                    open.pop();
                }
                open.push(next);
                next += 1;
            }
            while open
                .last()
                .is_some_and(|outer| statements[*outer].0.end < name.end)
            {
                open.pop();
            }
            for (_, exported_as) in open.iter().map(|around| &statements[*around]) {
                match exported_as {
                    None => declared.exported = true,
                    Some(name) => self.exports.push(Export {
                        name: name.clone(),
                        origin: ExportOrigin::Local(text[declared.range.clone()].to_string()),
                    }),
                }
            }
        }

        // `export default () => 1` exports a value without a name. The
        // keyword stands in for its declaration.
        let has_default = self
            .exports
            .iter()
            .any(|export| export.name == DEFAULT_EXPORT);
        if let Some(keyword) = links.default_keyword.filter(|_| !has_default) {
            self.top_level.push(TopLevel {
                range: keyword,
                kind: DEFAULT_EXPORT.to_string(),
                exported: true,
            });
            self.top_level.sort_by_key(|declared| declared.range.start);
        }
    }

    /// The binding of the name at a byte offset. The offset may also sit right
    /// behind the name, where a caret rests after typing it.
    pub fn binding_at(&self, offset: usize) -> Option<&Binding> {
        let after = self
            .names
            .partition_point(|(range, _)| range.start <= offset);
        let (range, binding) = self.names.get(after.checked_sub(1)?)?;
        (offset <= range.end).then(|| &self.bindings[*binding])
    }

    /// The member at a byte offset, found like `binding_at`.
    pub fn member_at(&self, offset: usize) -> Option<&Member> {
        let after = self
            .members
            .partition_point(|member| member.range.start <= offset);
        let member = self.members.get(after.checked_sub(1)?)?;
        (offset <= member.range.end).then_some(member)
    }

    pub fn top_level(&self) -> &[TopLevel] {
        &self.top_level
    }

    pub fn members(&self) -> &[Member] {
        &self.members
    }

    pub fn imports(&self) -> &[Import] {
        &self.imports
    }

    /// The sources the file takes every name of: `super` in `use super::*`.
    pub fn taken_whole(&self) -> &[String] {
        &self.taken_whole
    }

    pub fn exports(&self) -> &[Export] {
        &self.exports
    }

    /// The imports that declare a binding, when it comes from another file.
    /// More than one where an import is read two ways: the first that leads
    /// to a file counts.
    pub fn imports_of<'a>(&'a self, binding: &'a Binding) -> impl Iterator<Item = &'a Import> {
        self.imports
            .iter()
            .filter(|import| binding.declarations.contains(&import.local))
    }

    /// The uses of a name that nothing in the file declares.
    pub fn undeclared(&self, text: &str, name: &str) -> Option<&Binding> {
        self.bindings.iter().find(|binding| {
            let first = binding.references.first();
            binding.declarations.is_empty()
                && first.is_some_and(|first| &text[first.clone()] == name)
        })
    }

    /// Whether a binding is declared in the outermost scope of the file.
    pub fn is_top_level(&self, binding: &Binding) -> bool {
        binding.declarations.first().is_some_and(|first| {
            self.top_level
                .iter()
                .any(|declared| declared.range == *first)
        })
    }

    /// The bindings a name has in the outermost scope of the file. More
    /// than one where a type and a value share the name: other files import
    /// both by it.
    pub fn top_level_bindings<'a>(
        &'a self,
        text: &'a str,
        name: &'a str,
    ) -> impl Iterator<Item = &'a Binding> {
        let declared = self.top_level.iter();
        let named = declared.filter(move |declared| &text[declared.range.clone()] == name);
        let mut seen = Vec::new();
        named.filter_map(move |declared| {
            let binding = self.binding_at(declared.range.start)?;
            let first = binding.declarations.first()?.start;
            (!seen.contains(&first)).then(|| {
                seen.push(first);
                binding
            })
        })
    }

    /// The names other files can import a top-level name of this file by.
    pub fn exported_names(&self, text: &str, name: &str) -> Vec<String> {
        let own = self
            .top_level
            .iter()
            .any(|declared| declared.exported && &text[declared.range.clone()] == name);
        let renamed = self
            .exports
            .iter()
            .filter_map(|export| match &export.origin {
                ExportOrigin::Local(local) if local == name => Some(export.name.clone()),
                _ => None,
            });
        own.then(|| name.to_string())
            .into_iter()
            .chain(renamed)
            .collect()
    }

    /// The names the file uses that another file could have declared: names
    /// from the top of the file or from outside it, and members. A local
    /// variable is nobody else's business.
    pub fn used_names<'text>(&self, text: &'text str) -> BTreeSet<&'text str> {
        let variables = self
            .bindings
            .iter()
            .zip(&self.reachable)
            .filter(|(_, reachable)| **reachable)
            .filter_map(|(binding, _)| binding.references.first());
        let members = self
            .members
            .iter()
            .filter(|member| member.declared_as.is_none())
            .map(|member| &member.range);
        variables
            .chain(members)
            .map(|range| &text[range.clone()])
            .collect()
    }
}

#[cfg(test)]
#[path = "file_symbols_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "file_links_tests.rs"]
mod link_tests;

#[cfg(test)]
#[path = "python_tests.rs"]
mod python_tests;

#[cfg(test)]
#[path = "rust_tests.rs"]
mod rust_tests;

#[cfg(test)]
#[path = "go_tests.rs"]
mod go_tests;
