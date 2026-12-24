//! Answers the editor's questions about the name under the caret: the places
//! in the file that mean the same, its declarations and its usages. Inside
//! the file by scopes, across files by imports and the index, and by spelling
//! where neither can tell.

use super::answers::{CodeLocation, Occurrences, Usages};
use super::file_record::links_of;
use super::file_symbols::{Binding, ByteRange, Member};
use super::imports_query::{Import, DEFAULT_EXPORT, WHOLE_FILE};
use super::languages::{FileRole, LanguageSpec};
use super::link_graph::{self, use_leading_nowhere, uses_by, Use, Users};
use super::project::Project;
use super::source_text::{locations, read_each, top_of, Declared, SourceText};
use super::symbol_index::StoredDeclaration;
use std::path::Path;

/// How many files are read to find a name by its spelling: the uses of a
/// member, the imports of a name that lead nowhere, or the documents that
/// mention a symbol. A name like `id` is spelled in most files of a project.
/// An answer that left files out says so.
pub(super) const FILES_READ_BY_SPELLING: usize = 200;

/// The first files of a list that are read by spelling, and whether the list
/// was longer.
pub(super) fn read_by_spelling<T>(mut files: Vec<T>) -> (Vec<T>, bool) {
    let cut = files.len() > FILES_READ_BY_SPELLING;
    files.truncate(FILES_READ_BY_SPELLING);
    (files, cut)
}

/// Answers the editor's questions about the name at an offset. `text` is the
/// editor's current text, unsaved edits included, and `offset` counts UTF-16
/// units in it. A file type without a language gives an empty answer.
///
/// Without a project the answers stay inside the file. With one, an imported
/// name is followed to the file that declares it, and the uses of a name are
/// collected from every file that imports it. Other files are read from disk.
pub struct Navigator<'a> {
    project: Option<&'a Project>,
}

impl<'a> Navigator<'a> {
    pub fn in_file() -> Self {
        Self { project: None }
    }

    pub fn in_project(project: &'a Project) -> Self {
        Self {
            project: Some(project),
        }
    }

    /// The project to answer from when `file` is one of its files. `None`
    /// when the answers stay inside the open file: no project is open, or
    /// the file lies somewhere else. Nothing is looked up or read beside a
    /// file from somewhere else.
    pub(super) fn project_of(&self, file: &SourceText) -> Option<&'a Project> {
        self.project
            .filter(|project| project.holds(Path::new(file.path())))
    }

    fn across<'f>(&self, file: &'f SourceText<'f>) -> Option<AcrossFiles<'f>>
    where
        'a: 'f,
    {
        let project = self.project_of(file)?;
        Some(AcrossFiles { project, file })
    }

    pub fn occurrences(
        &self,
        path: &str,
        text: &str,
        offset: usize,
    ) -> Result<Option<Occurrences>, String> {
        let Some(file) = SourceText::open(path, text)? else {
            return Ok(None);
        };
        Ok(file.binding_at(offset).map(|binding| Occurrences {
            ranges: binding
                .occurrences()
                .iter()
                .map(|range| file.offset_range(range))
                .collect(),
            declaration: binding
                .declarations
                .first()
                .map(|range| file.offset_range(range)),
        }))
    }

    /// Where the name at `offset` is declared: in the file, in the file an
    /// import leads to, or wherever a declaration is spelled like it.
    pub fn declarations(
        &self,
        path: &str,
        text: &str,
        offset: usize,
    ) -> Result<Vec<CodeLocation>, String> {
        let Some(file) = SourceText::open(path, text)? else {
            return Ok(Vec::new());
        };
        let declared = self.declared(&file, offset)?.into_iter();
        Ok(declared.map(|declared| declared.at).collect())
    }

    pub(super) fn declared(
        &self,
        file: &SourceText,
        offset: usize,
    ) -> Result<Vec<Declared>, String> {
        let across = self.across(file);
        if let Some(binding) = file.binding_at(offset) {
            let elsewhere = match across {
                Some(across) => across.declarations_of(binding)?,
                None => Vec::new(),
            };
            if !elsewhere.is_empty() {
                return Ok(elsewhere);
            }
            return Ok(file.declared_by(binding));
        }
        match across.zip(file.member_at(offset)) {
            Some((across, member)) => across.member_declarations(member),
            None => Ok(Vec::new()),
        }
    }

    /// The places that use the name, without its declaration, sorted by path
    /// and then by line.
    pub fn usages(&self, path: &str, text: &str, offset: usize) -> Result<Usages, String> {
        let Some(file) = SourceText::open(path, text)? else {
            return Ok(Usages::default());
        };
        self.uses(&file, offset)
    }

    pub(super) fn uses(&self, file: &SourceText, offset: usize) -> Result<Usages, String> {
        let across = self.across(file);
        let binding = file.binding_at(offset);
        let mut found = Usages::default();
        if let Some(binding) = binding {
            let symbol = match across {
                Some(across) => across.symbol_of(binding)?,
                None => None,
            };
            found = match across.zip(symbol) {
                Some((across, symbol)) => across.uses_of(&symbol)?,
                None => Usages {
                    locations: file.locations(&binding.references),
                    truncated: false,
                },
            };
        }
        // A place is a variable or a member. It is both where a member is
        // declared as a name of its own scope, such as a method in a Python
        // class body, and in the short form `{ total }`, which names the
        // member and the variable of one spelling.
        if let Some((across, member)) = across.zip(file.member_at(offset)) {
            let of_member = across.member_uses(member)?;
            found.locations.extend(of_member.locations);
            found.truncated |= of_member.truncated;
        }
        // A place that is found for sure and by its spelling is sure.
        let place = |at: &CodeLocation| (at.path.clone(), at.line, at.column);
        found.locations.sort_by_key(|at| (place(at), at.candidate));
        found.locations.dedup_by(|b, a| place(a) == place(b));
        Ok(found)
    }
}

/// The places in a file that mean one of `uses`.
fn places_of(file: &SourceText, uses: &[Use]) -> Vec<CodeLocation> {
    let mut found = Vec::new();
    for used in uses {
        let ranges: Vec<ByteRange> = match used {
            Use::Own(name) => {
                let bindings = file.symbols().top_level_bindings(file.text(), name);
                bindings.flat_map(|b| b.references.clone()).collect()
            }
            Use::Shared(name) | Use::TakenWhole(name) => {
                let binding = file.symbols().undeclared(file.text(), name);
                binding.map_or_else(Vec::new, |b| b.references.clone())
            }
            // A name that is spelled the same but is not the import is
            // something else, and is left out.
            Use::Imported { local, source } | Use::LeadingNowhere { local, source } => {
                let bindings = file.imported(local, source);
                bindings.flat_map(|b| b.references.clone()).collect()
            }
            Use::Member {
                object,
                source,
                name,
            } => {
                let mut of_object = Vec::new();
                for binding in file.imported(object, source) {
                    let members = file.members_named(name).filter(|member| {
                        let object = member.object.as_ref();
                        object.is_some_and(|object| binding.references.contains(object))
                    });
                    of_object.extend(members.map(|member| member.range.clone()));
                }
                of_object
            }
            Use::Path { source, name } => {
                let behind = file.members_named(name).filter(|member| {
                    let path = member.path.as_ref();
                    path.is_some_and(|path| file.name(path) == source)
                });
                behind.map(|member| member.range.clone()).collect()
            }
        };
        let places = file.locations(&ranges).into_iter();
        found.extend(places.map(|at| CodeLocation {
            candidate: !used.is_sure(),
            ..at
        }));
    }
    found
}

fn is_code(path: &str) -> bool {
    LanguageSpec::of_role(path, FileRole::Code).is_some()
}

/// A declaration as other files see it: the file it stands in and its name
/// there.
#[derive(Debug, PartialEq)]
struct Symbol {
    file: String,
    name: String,
}

impl Symbol {
    fn of(stored: StoredDeclaration) -> Self {
        Self {
            file: stored.path,
            name: stored.declaration.name,
        }
    }
}

/// What stands in front of a member when that is a file, or the files of a
/// package: a name imported as a whole, or a path.
struct Namespace {
    /// As an import would name it.
    source: String,
    /// Empty for a path that leads nowhere.
    files: Vec<String>,
}

/// The questions that need the project: its index and the files on disk.
#[derive(Clone, Copy)]
struct AcrossFiles<'a> {
    project: &'a Project,
    file: &'a SourceText<'a>,
}

impl<'a> AcrossFiles<'a> {
    fn targets_of(&self, source: &str) -> Vec<String> {
        self.project
            .resolve(self.file.spec(), self.file.path(), source)
    }

    fn locations(&self, stored: Vec<StoredDeclaration>, candidate: bool) -> Vec<Declared> {
        locations(self.project, self.file, stored, candidate)
    }

    /// Each of `files` as a whole, as a declaration.
    fn tops_of(&self, files: &[String]) -> Vec<Declared> {
        let tops = files.iter().filter_map(|file| top_of(self.project, file));
        tops.collect()
    }

    /// The import behind a name and the files it leads to. An import can be
    /// read in more than one way where a name taken from a module may be a
    /// module itself; the first reading that leads somewhere counts.
    fn followed(&self, binding: &'a Binding) -> Option<(&'a Import, Vec<String>)> {
        let mut readings = self.file.symbols().imports_of(binding);
        readings.find_map(|import| {
            let files = self.targets_of(&import.source);
            (!files.is_empty()).then_some((import, files))
        })
    }

    /// What `files` export under `name`.
    fn exported(&self, files: &[String], name: &str) -> Result<Vec<StoredDeclaration>, String> {
        let index = self.project.index();
        let mut found = Vec::new();
        for file in files {
            found.extend(link_graph::exported(&index, file, name)?);
        }
        Ok(found)
    }

    /// The declarations of `name` in the files that share their names with
    /// the open one.
    fn shared(&self, name: &str) -> Result<Vec<StoredDeclaration>, String> {
        let mates = self.project.shares_names_with(self.file.path());
        let index = self.project.index();
        let mut found = Vec::new();
        for mate in &mates {
            found.extend(index.declarations_in(mate, name)?);
        }
        found.retain(|found| !found.declaration.member);
        Ok(found)
    }

    /// The declarations that are spelled `name` in the other files of the
    /// open file's language family. Whatever is looked up by its spelling
    /// alone is looked up here: a name of another language is another name.
    fn spelled(&self, name: &str) -> Result<Vec<StoredDeclaration>, String> {
        let file = self.file;
        let mut found = self.project.index().declarations_named(name)?;
        found.retain(|found| found.path != file.path() && file.spec().is_family_of(&found.path));
        Ok(found)
    }

    /// The declarations of a name outside the open file. Empty when the name
    /// is declared in the file, or nothing is known about it.
    fn declarations_of(&self, binding: &'a Binding) -> Result<Vec<Declared>, String> {
        let file = self.file;
        let by_name = |name: &str, wanted: fn(&StoredDeclaration) -> bool| {
            let found = self.spelled(name)?.into_iter();
            Ok(self.locations(found.filter(wanted).collect(), true))
        };
        // The last reading of an import is the one as it is written.
        let Some(import) = file.symbols().imports_of(binding).last() else {
            // A name the file neither declares nor imports: one of a file it
            // shares its names with, a global, or something a script file
            // shares.
            let undeclared = binding.declarations.is_empty();
            let Some(name) = binding.references.first().filter(|_| undeclared) else {
                return Ok(Vec::new());
            };
            let shared = self.shared(file.name(name))?;
            if !shared.is_empty() {
                return Ok(self.locations(shared, false));
            }
            return by_name(file.name(name), |found| !found.declaration.member);
        };
        match self.followed(binding) {
            Some((import, files)) if import.name == WHOLE_FILE => Ok(self.tops_of(&files)),
            Some((import, files)) => {
                let exported = self.exported(&files, &import.name)?;
                Ok(self.locations(exported, false))
            }
            // The import cannot be followed. What is exported under the same
            // name somewhere may be what it means.
            None => {
                let whole = import.name == WHOLE_FILE || import.name == DEFAULT_EXPORT;
                let name = if whole {
                    file.name(&import.local)
                } else {
                    import.name.as_str()
                };
                by_name(name, |found| {
                    found.declaration.exported && !found.declaration.member
                })
            }
        }
    }

    /// The files a member belongs to, when what stands in front of it is a
    /// file imported as a whole or a path.
    fn namespace_of(&self, member: &Member) -> Option<Namespace> {
        let file = self.file;
        if let Some(path) = &member.path {
            let source = file.name(path).to_string();
            let files = self.targets_of(&source);
            return Some(Namespace { source, files });
        }
        let binding = file.symbols().binding_at(member.object.as_ref()?.start)?;
        let (import, files) = self.followed(binding)?;
        (import.name == WHOLE_FILE).then(|| Namespace {
            source: import.source.clone(),
            files,
        })
    }

    /// The files of the module `name` below a namespace, in a language where
    /// a module can hold modules.
    fn module_in(&self, namespace: &Namespace, name: &str) -> Vec<String> {
        let module_of_name = self.file.spec().module_of_name();
        module_of_name.map_or_else(Vec::new, |module_of_name| {
            self.targets_of(&module_of_name(&namespace.source, name))
        })
    }

    fn member_declarations(&self, member: &Member) -> Result<Vec<Declared>, String> {
        let file = self.file;
        if let Some(kind) = &member.declared_as {
            return Ok(vec![file.declared_at(&member.range, kind)]);
        }
        let name = file.name(&member.range);
        if let Some(namespace) = self.namespace_of(member) {
            let modules = self.module_in(&namespace, name);
            if !modules.is_empty() {
                return Ok(self.tops_of(&modules));
            }
            let found = self.locations(self.exported(&namespace.files, name)?, false);
            if !found.is_empty() {
                return Ok(found);
            }
        }
        // Whatever the object is, a member declared under this name may be
        // the one. The open file is read as the editor has it.
        let declared_here = file.symbols().members().iter().filter_map(|other| {
            let kind = other.declared_as.as_ref()?;
            (file.name(&other.range) == name).then(|| file.declared_at(&other.range, kind))
        });
        let stored = self.spelled(name)?.into_iter();
        let elsewhere = stored.filter(|found| found.declaration.member);
        let mut found: Vec<Declared> = declared_here.collect();
        found.extend(self.locations(elsewhere.collect(), true));
        for declared in &mut found {
            declared.at.candidate = true;
        }
        found.sort_by(|a, b| {
            (&a.at.path, a.at.line, a.at.column).cmp(&(&b.at.path, b.at.line, b.at.column))
        });
        Ok(found)
    }

    /// The declaration a name of the open file stands for, when other files
    /// can use it too.
    fn symbol_of(&self, binding: &'a Binding) -> Result<Option<Symbol>, String> {
        let file = self.file;
        if file.symbols().imports_of(binding).next().is_some() {
            return match self.followed(binding) {
                Some((import, files)) => self.symbol_behind(&files, &import.name),
                None => Ok(None),
            };
        }
        let Some(declared) = binding.declarations.first() else {
            // Declared in a file the open one shares its names with.
            let Some(name) = binding.references.first() else {
                return Ok(None);
            };
            let found = self.shared(file.name(name))?.into_iter().next();
            return Ok(found.map(Symbol::of));
        };
        Ok(file.symbols().is_top_level(binding).then(|| Symbol {
            file: file.path().to_string(),
            name: file.name(declared).to_string(),
        }))
    }

    fn symbol_behind(&self, files: &[String], name: &str) -> Result<Option<Symbol>, String> {
        if name == WHOLE_FILE {
            return Ok(None);
        }
        let found = self.exported(files, name)?.into_iter().next();
        Ok(found.map(Symbol::of))
    }

    /// Every use of a symbol: in the open file as the editor has it, and in
    /// the files that import it as they are on disk.
    fn uses_of(&self, symbol: &Symbol) -> Result<Usages, String> {
        let file = self.file;
        let (mut users, truncated) = self.users_of(symbol)?;
        users.by_file.remove(file.path());

        // The index may be behind the editor, so the links of the open file
        // are made from its text. They are read like the stored ones.
        let mut here = Vec::new();
        if symbol.file == file.path() {
            here.push(Use::Own(symbol.name.clone()));
        } else if self
            .project
            .shares_names_with(file.path())
            .contains(&symbol.file)
        {
            here.push(Use::Shared(symbol.name.clone()));
        }
        let targets = |source: &str| self.targets_of(source);
        for link in links_of(file.path(), file.text(), file.symbols(), targets) {
            let holders = users.holders.iter();
            here.extend(holders.filter_map(|holder| uses_by(&link, holder)));
            here.extend(use_leading_nowhere(&link, &users, &symbol.name));
        }
        let mut locations = places_of(file, &here);
        let others = users.by_file.into_iter().collect();
        locations.extend(read_each(self.project, others, |other, uses| {
            places_of(other, uses)
        }));
        Ok(Usages {
            locations,
            truncated,
        })
    }

    /// The files that use a symbol according to the index, and whether some
    /// of those that may use it were left out.
    fn users_of(&self, symbol: &Symbol) -> Result<(Users, bool), String> {
        let file = self.file;
        let index = self.project.index();
        let exported_names = if symbol.file == file.path() {
            file.symbols().exported_names(file.text(), &symbol.name)
        } else {
            link_graph::exported_names(&index, &symbol.file, &symbol.name)?
        };
        let mut users = link_graph::users_of(&index, &symbol.file, exported_names)?;
        let nowhere = link_graph::users_leading_nowhere(&index, &users, &symbol.name)?;
        drop(index);
        // A document that links to the file imports it too, and uses none of
        // its names.
        users.by_file.retain(|user, _| is_code(user));
        let own = Use::Own(symbol.name.clone());
        users
            .by_file
            .entry(symbol.file.clone())
            .or_default()
            .push(own);
        for mate in self.project.shares_names_with(&symbol.file) {
            let shared = Use::Shared(symbol.name.clone());
            users.by_file.entry(mate).or_default().push(shared);
        }
        // An import that leads nowhere is known by its spelling alone.
        let family = LanguageSpec::for_path(&symbol.file);
        let related = |user: &String| family.is_some_and(|family| family.is_family_of(user));
        let nowhere = nowhere.into_iter().filter(|(user, _)| related(user));
        let (nowhere, cut) = read_by_spelling(nowhere.collect());
        for (user, uses) in nowhere {
            users.by_file.entry(user).or_default().extend(uses);
        }
        Ok((users, cut))
    }

    /// The uses of a member, found by its spelling in the files of the
    /// language family that use the name. A member of a file imported as a
    /// whole is a symbol like any other and is found exactly.
    fn member_uses(&self, member: &Member) -> Result<Usages, String> {
        let file = self.file;
        let name = file.name(&member.range);
        let symbol = match self.namespace_of(member) {
            Some(namespace) => self.symbol_behind(&namespace.files, name)?,
            None => None,
        };
        if let Some(symbol) = symbol {
            return self.uses_of(&symbol);
        }
        let spelled = |other: &SourceText| -> Vec<CodeLocation> {
            let uses = other.symbols().members().iter().filter(|candidate| {
                candidate.declared_as.is_none() && other.name(&candidate.range) == name
            });
            uses.map(|candidate| CodeLocation {
                candidate: true,
                ..other.location(&candidate.range)
            })
            .collect()
        };
        let mut found = Usages {
            locations: spelled(file),
            truncated: false,
        };
        // Only a member the project declares is looked for in other files:
        // `map` and `length` are spelled everywhere and declared nowhere.
        let declared = member.declared_as.is_some()
            || self
                .spelled(name)?
                .iter()
                .any(|found| found.declaration.member);
        if declared {
            let others = self.project.index().files_using_name(name)?.into_iter();
            let related = others
                .filter(|other| other != file.path() && file.spec().is_family_of(other))
                .map(|other| (other, ()));
            let (others, cut) = read_by_spelling(related.collect());
            let elsewhere = read_each(self.project, others, |other, _| spelled(other));
            found.locations.extend(elsewhere);
            found.truncated = cut;
        }
        Ok(found)
    }
}

#[cfg(test)]
#[path = "navigator_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "navigator_atlas_tests.rs"]
mod atlas_tests;

#[cfg(test)]
#[path = "navigator_project_tests.rs"]
mod project_tests;

#[cfg(test)]
#[path = "navigator_languages_tests.rs"]
mod languages_tests;

#[cfg(test)]
#[path = "navigator_measurements.rs"]
mod measurements;
