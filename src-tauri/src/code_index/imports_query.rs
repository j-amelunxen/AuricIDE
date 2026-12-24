//! Compiles the imports query of a language, refuses what it does not know,
//! and runs it over a parsed file: what the file takes from other files and
//! what it passes on.

use super::declarations_query::last_part;
use std::ops::Range;
use tree_sitter::{Language, Node, Query, QueryCursor, QueryProperty, StreamingIterator};

/// The other file's default export, as the name of an import.
pub const DEFAULT_EXPORT: &str = "default";
/// The other file as a whole (`import * as`), or every name of it (`export *`).
pub const WHOLE_FILE: &str = "*";

/// A name this file takes from another file.
#[derive(Debug, PartialEq)]
pub struct Import {
    /// Where it comes from, as written: `./sum`, `@/math`.
    pub source: String,
    /// What the other file calls it, or `default`, or `*`.
    pub name: String,
    /// Where the name stands that this file gives it.
    pub local: Range<usize>,
}

/// A name other files can take from this one, apart from the declarations
/// that are exported under their own names.
#[derive(Debug, PartialEq)]
pub struct Export {
    /// What other files import it by, or `default`, or `*` for every name of
    /// `origin`.
    pub name: String,
    pub origin: ExportOrigin,
}

#[derive(Debug, PartialEq)]
pub enum ExportOrigin {
    /// A name of this file: `export { sum as add }`, `export default sum`.
    Local(String),
    /// A name of another file that is passed on: `export { sum } from './sum'`.
    Other { source: String, name: String },
}

/// What the imports query found in one syntax tree.
#[derive(Default)]
pub(super) struct Links {
    pub imports: Vec<Import>,
    /// The sources this file takes every name of without naming one:
    /// `super` in `use super::*`.
    pub taken_whole: Vec<String>,
    pub exports: Vec<Export>,
    /// Declaration statements whose top-level names are exported, each with
    /// the name they are exported under when that is not their own.
    pub exported_declarations: Vec<(Range<usize>, Option<String>)>,
    /// The `default` keyword of the file's default export.
    pub default_keyword: Option<Range<usize>>,
}

/// What a capture name in an imports query means. The header of
/// `queries/ecma/imports.scm` describes them for whoever writes a query.
#[derive(Clone, Copy, PartialEq)]
enum Role {
    Source,
    ImportName,
    ImportLocal,
    ImportPrefix,
    ImportAll,
    ReexportName,
    ExportName,
    ExportLocal,
    ExportDeclaration,
    ExportDefault,
    /// A capture that starts with `_`: it only serves a predicate.
    Private,
}

impl Role {
    fn of(capture: &str) -> Result<Self, String> {
        match capture {
            "import.source" => Ok(Self::Source),
            "import.name" => Ok(Self::ImportName),
            "import.local" => Ok(Self::ImportLocal),
            "import.prefix" => Ok(Self::ImportPrefix),
            "import.all" => Ok(Self::ImportAll),
            "reexport.name" => Ok(Self::ReexportName),
            "export.name" => Ok(Self::ExportName),
            "export.local" => Ok(Self::ExportLocal),
            "export.declaration" => Ok(Self::ExportDeclaration),
            "export.default" => Ok(Self::ExportDefault),
            _ if capture.starts_with('_') => Ok(Self::Private),
            _ => Err(format!("unknown capture @{capture}")),
        }
    }
}

/// What a pattern states with `(#set! …)`.
#[derive(Clone, Default)]
struct Settings {
    name: Option<String>,
    exported_as: Option<String>,
    /// What stands between an `@import.prefix` and the source it is put in
    /// front of.
    join: Option<String>,
    /// `(#set! part "last")`: the local name is the end of the captured path.
    last_part: bool,
}

/// The start of a source that several imports share: `crate::shapes` in
/// `use crate::shapes::{Circle, Square}`.
struct Prefix {
    text: String,
    join: String,
    /// It applies to the imports whose names stand in here.
    reach: Range<usize>,
}

impl Settings {
    fn of(properties: &[QueryProperty]) -> Result<Self, String> {
        let mut settings = Self::default();
        for property in properties {
            let value = property.value.as_deref().map(str::to_string);
            match &*property.key {
                "name" if value.is_some() => settings.name = value,
                "as" if value.is_some() => settings.exported_as = value,
                "join" if value.is_some() => settings.join = value,
                "part" if value.as_deref() == Some("last") => settings.last_part = true,
                key => return Err(format!("unknown property {key}")),
            }
        }
        Ok(settings)
    }
}

/// A language's `imports.scm`, compiled and checked.
pub(super) struct ImportsQuery {
    query: Query,
    /// By capture index.
    roles: Vec<Role>,
    /// By pattern index.
    settings: Vec<Settings>,
}

impl ImportsQuery {
    pub(super) fn compile(language: &Language, source: &str) -> Result<Self, String> {
        let query = Query::new(language, source).map_err(|error| error.to_string())?;
        let roles = query
            .capture_names()
            .iter()
            .map(|capture| Role::of(capture))
            .collect::<Result<_, _>>()?;
        let settings = (0..query.pattern_count())
            .map(|pattern| Settings::of(query.property_settings(pattern)))
            .collect::<Result<_, _>>()?;
        Ok(Self {
            query,
            roles,
            settings,
        })
    }

    pub(super) fn run(&self, root: Node<'_>, text: &str) -> Links {
        let mut links = Links::default();
        let mut prefixes = Vec::new();
        let mut taken_whole = Vec::new();
        let mut cursor = QueryCursor::new();
        let mut matches = cursor.matches(&self.query, root, text.as_bytes());
        while let Some(found_match) = matches.next() {
            let settings = &self.settings[found_match.pattern_index];
            let captured = |wanted: Role| {
                let captures = found_match.captures().iter();
                let mut wanted =
                    captures.filter(|capture| self.roles[capture.index as usize] == wanted);
                wanted.next().map(|capture| capture.node)
            };
            if let Some(prefix) = captured(Role::ImportPrefix) {
                let around = prefix.parent().unwrap_or(prefix);
                prefixes.push(Prefix {
                    text: text[prefix.byte_range()].to_string(),
                    join: settings.join.clone().unwrap_or_default(),
                    reach: prefix.end_byte()..around.end_byte(),
                });
                continue;
            }
            if let Some(source) = captured(Role::ImportAll) {
                // Read like an import that stands where its source does, so
                // the prefixes around it reach it.
                taken_whole.push(Import {
                    source: text[source.byte_range()].to_string(),
                    name: WHOLE_FILE.to_string(),
                    local: source.byte_range(),
                });
                continue;
            }
            let node = |wanted: Role| captured(wanted).map(|node| node.byte_range());
            let found = Found {
                text,
                settings,
                source: node(Role::Source),
                import_name: node(Role::ImportName),
                import_local: node(Role::ImportLocal),
                reexport_name: node(Role::ReexportName),
                export_name: node(Role::ExportName),
                export_local: node(Role::ExportLocal),
                export_declaration: node(Role::ExportDeclaration),
                export_default: node(Role::ExportDefault),
            };
            found.add_to(&mut links);
        }
        prefixes.sort_by_key(|prefix| std::cmp::Reverse(prefix.reach.start));
        links.imports = prefixed(links.imports, &prefixes);
        let taken_whole = prefixed(taken_whole, &prefixes).into_iter();
        links.taken_whole = taken_whole.map(|import| import.source).collect();
        links
    }
}

/// Puts each prefix in front of the sources in its reach. The prefixes come
/// with the innermost first. An import that names no source and stands
/// behind no prefix says nothing and is left out.
fn prefixed(mut imports: Vec<Import>, prefixes: &[Prefix]) -> Vec<Import> {
    for prefix in prefixes {
        let reach = &prefix.reach;
        let reached = |import: &&mut Import| {
            reach.start <= import.local.start && import.local.end <= reach.end
        };
        for import in imports.iter_mut().filter(reached) {
            import.source = if import.source.is_empty() {
                prefix.text.clone()
            } else {
                format!("{}{}{}", prefix.text, prefix.join, import.source)
            };
        }
    }
    imports.retain(|import| !import.source.is_empty());
    imports
}

/// The captures of one match.
struct Found<'a> {
    text: &'a str,
    settings: &'a Settings,
    source: Option<Range<usize>>,
    import_name: Option<Range<usize>>,
    import_local: Option<Range<usize>>,
    reexport_name: Option<Range<usize>>,
    export_name: Option<Range<usize>>,
    export_local: Option<Range<usize>>,
    export_declaration: Option<Range<usize>>,
    export_default: Option<Range<usize>>,
}

impl Found<'_> {
    fn text_of(&self, range: &Option<Range<usize>>) -> Option<String> {
        range.clone().map(|range| self.text[range].to_string())
    }

    /// The import this match is, when it gives a name to this file. A name
    /// in a list states no source: it takes the prefix of the list.
    fn import(&self) -> Option<Import> {
        let local = self.import_local.clone().or(self.import_name.clone())?;
        let stated = self.settings.name.clone();
        let name = stated
            .or_else(|| self.text_of(&self.import_name))
            .unwrap_or_else(|| self.text[local.clone()].to_string());
        let local = match self.settings.last_part {
            true => last_part(self.text, local),
            false => local,
        };
        Some(Import {
            source: self.text_of(&self.source).unwrap_or_default(),
            name,
            local,
        })
    }

    fn add_to(self, links: &mut Links) {
        let stated_name = || self.settings.name.clone();
        let exported_as = || {
            self.settings
                .exported_as
                .clone()
                .or_else(|| self.text_of(&self.export_name))
        };
        // A link with a name in this file is an import, one without passes
        // a name on.
        if let Some(import) = self.import() {
            links.imports.push(import);
        } else if let Some(source) = self.text_of(&self.source) {
            if let Some(name) = stated_name().or_else(|| self.text_of(&self.reexport_name)) {
                links.exports.push(Export {
                    name: exported_as().unwrap_or_else(|| name.clone()),
                    origin: ExportOrigin::Other { source, name },
                });
            }
        } else if let Some(local) = self.text_of(&self.export_local) {
            links.exports.push(Export {
                name: exported_as().unwrap_or_else(|| local.clone()),
                origin: ExportOrigin::Local(local),
            });
        } else if let Some(declaration) = self.export_declaration {
            links
                .exported_declarations
                .push((declaration, self.settings.exported_as.clone()));
        } else if let Some(keyword) = self.export_default {
            links.default_keyword = Some(keyword);
        }
    }
}

#[cfg(test)]
#[path = "imports_query_tests.rs"]
mod tests;
