use super::ImportsQuery;
use tree_sitter::Language;

fn compile(source: &str) -> Result<ImportsQuery, String> {
    let language: Language = tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into();
    ImportsQuery::compile(&language, source)
}

fn error_of(source: &str) -> String {
    match compile(source) {
        Ok(_) => panic!("the query should have been refused: {source}"),
        Err(error) => error,
    }
}

#[test]
fn a_query_with_the_known_captures_compiles() {
    let source = r#"
        ((import_statement
          (import_clause (identifier) @import.local)
          source: (string (string_fragment) @import.source))
          (#set! name "default"))
        (export_statement declaration: (_) @export.declaration)
    "#;
    assert!(compile(source).is_ok());
}

#[test]
fn a_capture_nobody_reads_is_refused() {
    assert!(error_of("(identifier) @import.sorce").contains("@import.sorce"));
    assert!(error_of("(identifier) @export").contains("@export"));
}

#[test]
fn a_capture_for_a_predicate_only_is_allowed() {
    let source = r#"((identifier) @_name (#eq? @_name "require"))"#;
    assert!(compile(source).is_ok());
}

#[test]
fn an_unknown_setting_is_refused() {
    let source = r#"((identifier) @import.local (#set! kind "default"))"#;
    assert!(error_of(source).contains("kind"));
}

#[test]
fn an_import_of_every_name_gets_the_prefixes_around_it() {
    let language: Language = tree_sitter_rust::LANGUAGE.into();
    let source = r#"
        (use_wildcard (_) @import.all)
        ((scoped_use_list path: (_) @import.prefix) (#set! join "::"))
    "#;
    let query = ImportsQuery::compile(&language, source).unwrap();
    let text = "use super::*;\nuse crate::shapes::{circle::*, Square};\n";
    let mut parser = tree_sitter::Parser::new();
    parser.set_language(&language).unwrap();
    let tree = parser.parse(text, None).unwrap();
    let links = query.run(tree.root_node(), text);
    assert_eq!(links.taken_whole, ["super", "crate::shapes::circle"]);
    assert!(links.imports.is_empty());
}
