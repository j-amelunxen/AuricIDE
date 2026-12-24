use super::DeclarationsQuery;
use tree_sitter::Language;

fn compile(source: &str) -> Result<DeclarationsQuery, String> {
    let language: Language = tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into();
    DeclarationsQuery::compile(&language, source)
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
        (statement_block) @scope.block
        (identifier) @reference
        ((variable_declaration (variable_declarator name: (_) @declaration.variable))
          (#set! scope "function"))
    "#;
    assert!(compile(source).is_ok());
}

#[test]
fn a_capture_nobody_reads_is_refused() {
    assert!(error_of("(identifier) @refrence").contains("@refrence"));
    assert!(error_of("(statement_block) @scope.loop").contains("@scope.loop"));
    assert!(error_of("(identifier) @declaration.").contains("@declaration."));
}

#[test]
fn an_unknown_placement_is_refused() {
    let source = r#"((identifier) @declaration.variable (#set! scope "global"))"#;
    assert!(error_of(source).contains("global"));
    let source = r#"((identifier) @declaration.variable (#set! hoist "function"))"#;
    assert!(error_of(source).contains("hoist"));
}

#[test]
fn a_node_kind_the_grammar_lacks_is_refused() {
    assert!(compile("(jsx_opening_element) @scope.block").is_err());
}

#[test]
fn the_captures_and_settings_for_types_keys_and_strings_compile() {
    let source = r#"
        (type_identifier) @reference.type
        (string (string_fragment) @reference.braced)
        ((type_alias_declaration name: (type_identifier) @declaration.type)
          (#set! space "type"))
        ((lexical_declaration (variable_declarator name: (_) @declaration.variable))
          (#set! space "value"))
        ((shorthand_property_identifier) @member (#set! also "variable"))
        (pair key: (property_identifier) @variable)
        (new_expression
          constructor: (identifier) @variable.given
          arguments: (arguments (identifier) @variable))
        (class_declaration name: (type_identifier) @variable.where)
    "#;
    assert!(compile(source).is_ok());
}

#[test]
fn an_unknown_space_or_second_role_is_refused() {
    let source = r#"((identifier) @declaration.variable (#set! space "macro"))"#;
    assert!(error_of(source).contains("macro"));
    let source = r#"((identifier) @member (#set! also "type"))"#;
    assert!(error_of(source).contains("type"));
    assert!(error_of("(identifier) @variable.maybe").contains("@variable.maybe"));
    assert!(error_of("(identifier) @reference.value").contains("@reference.value"));
}

#[test]
fn the_names_between_braces_are_found_and_nothing_else() {
    let names = |string: &str| -> Vec<String> {
        let text = format!("xx{string}");
        let found = super::names_in_braces(&text, 2..text.len());
        found
            .into_iter()
            .map(|range| text[range].to_string())
            .collect()
    };
    assert_eq!(
        names("{name} and {größe:>8}, {_x:?}"),
        ["name", "größe", "_x"]
    );
    assert_eq!(names("{}{0}{:?}{1:x}{_}"), [""; 0]);
    assert_eq!(names("{{name}} {{{name}}} {{"), ["name"]);
    assert_eq!(names("{name.len} {name!r} { name } {name"), [""; 0]);
}
