use super::{locations, SourceText};
use crate::code_index::symbol_index::{DeclarationRow, FileRecord, Stamp};
use crate::code_index::test_sandbox::Sandbox;

const OPEN: &str = "export function send() {}\n";

fn project() -> Sandbox {
    Sandbox::with(&[
        ("open.ts", OPEN),
        ("other.ts", "export function send() {}\n"),
    ])
}

/// How a name was found says nothing about where it is declared: the mark is
/// set for the open file as for every other.
#[test]
fn a_declaration_in_the_open_file_carries_the_candidate_mark_like_the_others() {
    let project = project();
    let indexer = project.scanned();
    let path = project.path("open.ts");
    let open = SourceText::open(&path, OPEN).unwrap().unwrap();
    for candidate in [true, false] {
        let stored = indexer.project().index().declarations_named("send");
        let found = locations(indexer.project(), &open, stored.unwrap(), candidate);
        let marks: Vec<bool> = found.iter().map(|found| found.at.candidate).collect();
        assert_eq!(marks, [candidate, candidate]);
    }
}

#[test]
fn a_stored_declaration_outside_the_project_is_no_place() {
    let project = project();
    project.write_outside("outside.ts", "export function send() {}\n");
    let indexer = project.scanned();
    let outside = project.around().join("outside.ts");
    let record = FileRecord {
        language: "typescript",
        declarations: vec![DeclarationRow {
            name: "send".into(),
            kind: "function".into(),
            line: 1,
            column: 17,
            exported: true,
            member: false,
        }],
        ..Default::default()
    };
    let stamp = Stamp {
        modified_ms: 0,
        size: 0,
    };
    let index = indexer.project().index();
    index
        .update(&outside.to_string_lossy(), stamp, &record)
        .unwrap();
    let stored = index.declarations_named("send").unwrap();
    assert_eq!(stored.len(), 3);
    drop(index);
    let path = project.path("open.ts");
    let open = SourceText::open(&path, OPEN).unwrap().unwrap();
    let found = locations(indexer.project(), &open, stored, false);
    let paths: Vec<&str> = found.iter().map(|found| found.at.path.as_str()).collect();
    assert_eq!(paths, [project.path("open.ts"), project.path("other.ts")]);
}
