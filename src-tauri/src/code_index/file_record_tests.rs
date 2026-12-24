//! What the text of a file becomes in the index, without an index or a
//! project: where a source leads is whatever the test says.

use super::{links_of, record};
use crate::code_index::file_symbols::FileSymbols;
use crate::code_index::languages::LanguageSpec;
use crate::code_index::symbol_index::LinkRow;

fn symbols(path: &str, text: &str) -> FileSymbols {
    let spec = LanguageSpec::for_path(path).expect("a known file type");
    FileSymbols::parse(spec, text).expect("the source parses")
}

/// A row as (local, imported, exported, source, target).
type Row<'a> = (
    Option<&'a str>,
    &'a str,
    Option<&'a str>,
    &'a str,
    Option<&'a str>,
);

fn spell(row: &LinkRow) -> Row<'_> {
    (
        row.local_name.as_deref(),
        row.imported_name.as_str(),
        row.exported_name.as_deref(),
        row.source.as_str(),
        row.target_file.as_deref(),
    )
}

fn spelled(rows: &[LinkRow]) -> Vec<Row<'_>> {
    rows.iter().map(spell).collect()
}

/// Where each source leads, for the sources a test knows.
type Known = [(&'static str, &'static [&'static str])];

fn leading(known: &'static Known) -> impl Fn(&str) -> Vec<String> {
    move |source: &str| {
        let found = known.iter().find(|(written, _)| *written == source);
        found.map_or_else(Vec::new, |(_, files)| {
            files.iter().map(|file| file.to_string()).collect()
        })
    }
}

#[test]
fn a_link_has_a_row_for_each_file_it_leads_to_or_one_that_leads_nowhere() {
    let text = "import { sum } from './sum';\nimport { gone } from './gone';\n";
    let targets = leading(&[("./sum", &["/p/sum.ts", "/p/sum.d.ts"])]);
    let rows = links_of("/p/main.ts", text, &symbols("/p/main.ts", text), targets);
    assert_eq!(
        spelled(&rows),
        [
            (Some("sum"), "sum", None, "./sum", Some("/p/sum.ts")),
            (Some("sum"), "sum", None, "./sum", Some("/p/sum.d.ts")),
            (Some("gone"), "gone", None, "./gone", None),
        ]
    );
}

#[test]
fn an_export_under_another_name_leads_to_the_file_itself() {
    let text = "function sum() {}\nexport { sum as add };\nexport { one } from './one';\n";
    let targets = leading(&[("./one", &["/p/one.ts"])]);
    let rows = links_of("/p/sum.ts", text, &symbols("/p/sum.ts", text), targets);
    assert_eq!(
        spelled(&rows),
        [
            (None, "sum", Some("add"), "", Some("/p/sum.ts")),
            (None, "one", Some("one"), "./one", Some("/p/one.ts")),
        ]
    );
}

#[test]
fn an_import_that_can_be_read_two_ways_has_the_rows_of_both_readings() {
    // The module `kit.tool` first, then the name `tool` of `kit`, which a
    // Python file passes on like every name at its top.
    let text = "from kit import tool\n";
    let targets = leading(&[
        ("kit.tool", &["/p/kit/tool.py"]),
        ("kit", &["/p/kit/__init__.py"]),
    ]);
    let rows = links_of("/p/app.py", text, &symbols("/p/app.py", text), targets);
    assert_eq!(
        spelled(&rows),
        [
            (Some("tool"), "*", None, "kit.tool", Some("/p/kit/tool.py")),
            (
                None,
                "tool",
                Some("tool"),
                "kit",
                Some("/p/kit/__init__.py")
            ),
            (
                Some("tool"),
                "tool",
                None,
                "kit",
                Some("/p/kit/__init__.py")
            ),
        ]
    );
}

#[test]
fn a_name_behind_a_path_is_a_row_when_the_path_leads_to_a_file() {
    let text = "fn run() -> usize {\n    crate::shapes::SIDES + elsewhere::count()\n}\n";
    let targets = leading(&[("crate::shapes", &["/p/src/shapes.rs"])]);
    let rows = links_of(
        "/p/src/lib.rs",
        text,
        &symbols("/p/src/lib.rs", text),
        targets,
    );
    assert_eq!(
        spelled(&rows),
        [(
            None,
            "SIDES",
            None,
            "crate::shapes",
            Some("/p/src/shapes.rs")
        )]
    );
}

#[test]
fn a_record_keeps_what_other_files_can_reach_and_the_names_the_file_uses() {
    let text = "import { sum } from './sum';\n\
                export function total(box: Box) {\n  return sum(box.size);\n}\n\
                class Box {\n  size = 1;\n}\n";
    let path = "/p/total.ts";
    let found = record("typescript", path, text, &symbols(path, text), leading(&[]));
    assert_eq!(found.language, "typescript");
    // The local name of an import is declared in the file it comes from.
    let declared: Vec<(&str, &str, usize, bool, bool)> = found
        .declarations
        .iter()
        .map(|row| (&*row.name, &*row.kind, row.line, row.exported, row.member))
        .collect();
    assert_eq!(
        declared,
        [
            ("total", "function", 2, true, false),
            ("Box", "class", 5, false, false),
            ("size", "field", 6, false, true),
        ]
    );
    assert_eq!(found.links.len(), 1);
    assert_eq!(found.used_names, ["Box", "size", "sum"]);
}
