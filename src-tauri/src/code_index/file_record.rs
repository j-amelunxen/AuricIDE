//! Turns what a file contains into what the index stores of it: its
//! declarations, the names it uses and its links to other files.

use super::file_symbols::FileSymbols;
use super::imports_query::{ExportOrigin, Import, WHOLE_FILE};
use super::symbol_index::{DeclarationRow, FileRecord, LinkRow};
use super::text_index::TextIndex;
use std::collections::{BTreeSet, HashMap, HashSet};

/// What the index keeps of a file. `targets` says which project files a
/// source as written in the file leads to.
pub(super) fn record(
    language: &'static str,
    path: &str,
    text: &str,
    symbols: &FileSymbols,
    targets: impl Fn(&str) -> Vec<String>,
) -> FileRecord {
    let lines = TextIndex::new(text);
    let declaration = |range: &std::ops::Range<usize>, kind: &str, exported, member| {
        let position = lines.position(range);
        DeclarationRow {
            name: text[range.clone()].to_string(),
            kind: kind.to_string(),
            line: position.line,
            column: position.column,
            exported,
            member,
        }
    };
    // The local name of an import is declared in the file it comes from.
    let imported: HashSet<_> = symbols
        .imports()
        .iter()
        .map(|import| &import.local)
        .collect();
    let top_level = symbols
        .top_level()
        .iter()
        .filter(|declared| !imported.contains(&declared.range))
        .map(|declared| declaration(&declared.range, &declared.kind, declared.exported, false));
    let members = symbols.members().iter().filter_map(|member| {
        let kind = member.declared_as.as_deref()?;
        Some(declaration(&member.range, kind, false, true))
    });

    FileRecord {
        language,
        declarations: top_level.chain(members).collect(),
        links: links_of(path, text, symbols, targets),
        used_names: symbols
            .used_names(text)
            .into_iter()
            .map(str::to_string)
            .collect(),
    }
}

/// The rows of a file's links. A link that leads to several files gets a
/// row for each, one that leads nowhere a row without a target. The index
/// stores them for a file on disk; for the open file they are made from the
/// editor's text, so both are read by the same rules.
pub(super) fn links_of(
    path: &str,
    text: &str,
    symbols: &FileSymbols,
    targets: impl Fn(&str) -> Vec<String>,
) -> Vec<LinkRow> {
    let mut rows = Vec::new();
    let mut add = |link: LinkRow, targets: Vec<String>| {
        let mut targets: Vec<Option<String>> = targets.into_iter().map(Some).collect();
        if targets.is_empty() {
            targets.push(None);
        }
        rows.extend(targets.into_iter().map(|target_file| LinkRow {
            target_file,
            ..link.clone()
        }));
    };
    // Where an imported name at the top of a file can be imported from
    // that file in turn, the file passes it on.
    let passed_on = |import: &Import| {
        let top_level = symbols.top_level().iter();
        let mut exported = top_level.filter(|declared| declared.exported);
        import.name != WHOLE_FILE && exported.any(|declared| declared.range == import.local)
    };
    for import in symbols.imports() {
        let local = &text[import.local.clone()];
        let link = row(Some(local), &import.name, None, &import.source);
        let found = targets(&import.source);
        if passed_on(import) {
            let passing = row(None, &import.name, Some(local), &import.source);
            add(passing, found.clone());
        }
        add(link, found);
    }
    for source in symbols.taken_whole() {
        add(row(None, WHOLE_FILE, None, source), targets(source));
    }
    for export in symbols.exports() {
        let name = Some(export.name.as_str());
        match &export.origin {
            ExportOrigin::Local(local) => add(row(None, local, name, ""), vec![path.to_string()]),
            ExportOrigin::Other {
                source,
                name: other,
            } => {
                add(row(None, other, name, source), targets(source));
            }
        }
    }
    // A name behind a path, such as `crate::shapes::SIDES`, uses what the
    // path leads to without an import. Only paths that lead to a file
    // of the project are kept.
    let behind_paths: BTreeSet<(&str, &str)> = symbols
        .members()
        .iter()
        .filter_map(|member| Some((&text[member.path.clone()?], &text[member.range.clone()])))
        .collect();
    let mut known: HashMap<&str, Vec<String>> = HashMap::new();
    for (source, name) in behind_paths {
        let found = known.entry(source).or_insert_with(|| targets(source));
        if !found.is_empty() {
            add(row(None, name, None, source), found.clone());
        }
    }
    rows
}

/// A row of a link that leads nowhere yet.
fn row(local: Option<&str>, imported: &str, exported: Option<&str>, source: &str) -> LinkRow {
    LinkRow {
        local_name: local.map(str::to_string),
        imported_name: imported.to_string(),
        exported_name: exported.map(str::to_string),
        source: source.to_string(),
        target_file: None,
    }
}

#[cfg(test)]
#[path = "file_record_tests.rs"]
mod tests;
