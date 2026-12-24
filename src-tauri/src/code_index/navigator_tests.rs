use super::{CodeLocation, Navigator, Occurrences, Usages};
use crate::code_index::answers::OffsetRange;

const PATH: &str = "/workspace/src/sum.ts";
// The comment's emoji takes two UTF-16 units and four bytes, so every offset
// behind it differs between the two ways of counting.
const TEXT: &str =
    "// 🙂\nconst total = 1;\nfunction add(total: number) {\n  return total + 1;\n}\n\
                    console.log(total);\n";

fn range(from: usize, to: usize) -> OffsetRange {
    OffsetRange { from, to }
}

fn location(line: usize, column: usize, length: usize, line_text: &str) -> CodeLocation {
    CodeLocation {
        path: PATH.to_string(),
        line,
        column,
        length,
        line_text: line_text.to_string(),
        candidate: false,
    }
}

#[test]
fn occurrences_are_utf16_ranges_of_one_binding() {
    let found = Navigator::in_file().occurrences(PATH, TEXT, 89).unwrap();
    assert_eq!(
        found,
        Some(Occurrences {
            ranges: vec![range(12, 17), range(87, 92)],
            declaration: Some(range(12, 17)),
        })
    );
}

#[test]
fn occurrences_of_a_name_from_outside_the_file_have_no_declaration() {
    let text = "console.log(1);\nconsole.log(2);\n";
    let found = Navigator::in_file().occurrences(PATH, text, 2).unwrap();
    assert_eq!(
        found,
        Some(Occurrences {
            ranges: vec![range(0, 7), range(16, 23)],
            declaration: None,
        })
    );
}

#[test]
fn an_offset_that_is_not_on_a_name_has_no_occurrences() {
    assert_eq!(
        Navigator::in_file().occurrences(PATH, TEXT, 56).unwrap(),
        None
    );
    assert_eq!(
        Navigator::in_file()
            .occurrences(PATH, TEXT, 100_000)
            .unwrap(),
        None
    );
}

#[test]
fn a_declaration_is_a_line_and_column_with_the_line_text() {
    assert_eq!(
        Navigator::in_file().declarations(PATH, TEXT, 64).unwrap(),
        [location(3, 14, 5, "function add(total: number) {")]
    );
}

#[test]
fn every_merged_declaration_is_listed() {
    let text =
        "function parse(input: string): void;\nfunction parse(input: unknown) {}\nparse(1);\n";
    let declarations = Navigator::in_file().declarations(PATH, text, 72).unwrap();
    assert_eq!(
        declarations,
        [
            location(1, 10, 5, "function parse(input: string): void;"),
            location(2, 10, 5, "function parse(input: unknown) {}"),
        ]
    );
}

#[test]
fn a_name_from_outside_the_file_has_no_declaration_here() {
    let text = "console.log(1);\n";
    assert_eq!(
        Navigator::in_file().declarations(PATH, text, 2).unwrap(),
        []
    );
}

#[test]
fn usages_leave_the_declaration_out() {
    assert_eq!(
        Navigator::in_file()
            .usages(PATH, TEXT, 13)
            .unwrap()
            .locations,
        [location(6, 13, 5, "console.log(total);")]
    );
    assert_eq!(
        Navigator::in_file()
            .usages(PATH, TEXT, 89)
            .unwrap()
            .locations,
        [location(6, 13, 5, "console.log(total);")]
    );
}

#[test]
fn usages_come_in_file_order() {
    let text = "use(total);\nconst total = 1;\nuse(total, total);\n";
    let lines: Vec<(usize, usize)> = Navigator::in_file()
        .usages(PATH, text, 20)
        .unwrap()
        .locations
        .iter()
        .map(|usage| (usage.line, usage.column))
        .collect();
    assert_eq!(lines, [(1, 5), (3, 5), (3, 12)]);
}

#[test]
fn an_unsupported_file_type_gives_empty_answers_not_errors() {
    let path = "/workspace/notes.md";
    assert_eq!(Navigator::in_file().occurrences(path, TEXT, 13), Ok(None));
    assert_eq!(
        Navigator::in_file().declarations(path, TEXT, 13),
        Ok(Vec::new())
    );
    assert_eq!(
        Navigator::in_file().usages(path, TEXT, 13),
        Ok(Usages::default())
    );
}

#[test]
fn a_very_long_line_is_cut_in_the_answer() {
    let text = format!(
        "const total = 1; const filler = '{}';\nuse(total);\n",
        "x".repeat(5_000)
    );
    let declarations = Navigator::in_file().declarations(PATH, &text, 8).unwrap();
    assert_eq!(declarations[0].line_text.chars().count(), 300);
    assert!(declarations[0].line_text.starts_with("const total = 1;"));
}

#[test]
fn a_location_serialises_with_camel_case_keys() {
    let json = serde_json::to_value(location(2, 7, 5, "const total = 1;")).unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "path": PATH,
            "line": 2,
            "column": 7,
            "length": 5,
            "lineText": "const total = 1;",
        })
    );
}
