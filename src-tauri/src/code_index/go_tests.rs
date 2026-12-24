//! Go read from source text: which occurrences of a word mean the same
//! name, what a file imports and what it declares for others.

use super::link_tests::{declared, import, imports, member, members, top_level};
use super::tests::{bound_with, declared_at, NONE};

#[test]
fn a_short_declaration_that_names_a_variable_again_uses_it() {
    let source = "package main\nfunc run() error {\n\tfirst, failed := one()\n\t\
                  second, failed := two()\n\tif failed != nil {\n\t\treturn failed\n\t}\n\t\
                  _ = first + second\n\treturn nil\n}\n";
    assert_eq!(bound_with("go", source, "failed", 0), [0, 1, 2, 3]);
    assert_eq!(declared_at("go", source, "failed", 3), [0]);
    assert_eq!(bound_with("go", source, "second", 0), [0, 1]);
}

#[test]
fn a_named_result_is_used_by_a_short_declaration_in_the_body() {
    let source = "package main\nfunc run() (failed error) {\n\tfirst, failed := one()\n\t\
                  return failed\n}\n";
    assert_eq!(bound_with("go", source, "failed", 0), [0, 1, 2]);
    assert_eq!(declared_at("go", source, "failed", 2), [0]);
}

#[test]
fn a_declaration_in_a_block_shadows_from_its_line_on() {
    let source = "package main\nfunc run(values []int) {\n\t\
                  for _, item := range values {\n\t\titem := item\n\t\tuse(item)\n\t}\n}\n";
    assert_eq!(bound_with("go", source, "item", 0), [0, 2]);
    assert_eq!(bound_with("go", source, "item", 1), [1, 3]);
}

const DECLARATIONS: &str = "package main\nconst Limit = 10\nvar counter int\n\
                            type Box struct{ size int }\n\
                            func (box Box) Grow(amount int) (result int, failed error) {\n\t\
                            var extra = amount\n\tconst step = 1\n\t\
                            result = box.size + extra + step + counter + Limit\n\t\
                            return result, failed\n}\nfunc Open() {}\nfunc hidden() {}\n";

#[test]
fn variables_constants_parameters_results_and_receivers_are_declared() {
    let words = [
        "box", "amount", "failed", "extra", "step", "counter", "Limit",
    ];
    for word in words {
        assert_eq!(bound_with("go", DECLARATIONS, word, 1), [0, 1], "{word}");
        assert_eq!(declared_at("go", DECLARATIONS, word, 1), [0], "{word}");
    }
    assert_eq!(bound_with("go", DECLARATIONS, "result", 0), [0, 1, 2]);
}

#[test]
fn a_name_that_starts_with_a_capital_is_exported() {
    assert_eq!(
        top_level("go", DECLARATIONS),
        [
            declared("Limit", "constant", true),
            declared("counter", "variable", false),
            declared("Box", "type", true),
            declared("Open", "function", true),
            declared("hidden", "function", false),
        ]
    );
}

#[test]
fn methods_and_fields_are_members() {
    assert_eq!(
        members("go", DECLARATIONS),
        [
            member("size", Some("field"), None),
            member("Grow", Some("method"), None),
            member("size", None, Some("box")),
        ]
    );
}

#[test]
fn if_for_and_switch_keep_what_they_declare() {
    let source = "package main\nfunc run(value any) int {\n\t\
                  if size := measure(value); size > 0 {\n\t\treturn size\n\t}\n\t\
                  for index := 0; index < 3; index++ {\n\t\tuse(index)\n\t}\n\t\
                  switch kind := value.(type) {\n\tcase int:\n\t\treturn kind\n\t}\n\t\
                  size := 0\n\treturn size\n}\n";
    assert_eq!(bound_with("go", source, "size", 0), [0, 1, 2]);
    assert_eq!(bound_with("go", source, "size", 3), [3, 4]);
    assert_eq!(bound_with("go", source, "index", 0), [0, 1, 2, 3]);
    assert_eq!(bound_with("go", source, "kind", 0), [0, 1]);
}

#[test]
fn a_block_keeps_its_names_from_the_block_next_to_it() {
    let source = "package main\nfunc run(flag bool) {\n\tif flag {\n\t\tinner := 1\n\t\t\
                  use(inner)\n\t} else {\n\t\tuse(inner)\n\t}\n}\n";
    assert_eq!(bound_with("go", source, "inner", 0), [0, 1]);
    assert_eq!(declared_at("go", source, "inner", 2), NONE);
}

#[test]
fn a_label_is_not_a_variable() {
    let source = "package main\nfunc run() {\n\touter := 1\nouter:\n\tfor {\n\t\t\
                  break outer\n\t}\n\t_ = outer\n}\n";
    assert_eq!(bound_with("go", source, "outer", 0), [0, 3]);
    assert_eq!(bound_with("go", source, "outer", 1), NONE);
    assert_eq!(bound_with("go", source, "outer", 2), NONE);
}

const IMPORTS: &str = "package main\nimport (\n\t\"fmt\"\n\tgeo \"example.com/kit/shapes\"\n\t\
                       \"example.com/kit/tools\"\n)\n\
                       func run() { fmt.Println(geo.Unit(), tools.Hammer) }\n";

#[test]
fn imports_are_read_with_and_without_a_name_of_their_own() {
    assert_eq!(
        imports("go", IMPORTS),
        [
            import("fmt", "*", "fmt"),
            import("example.com/kit/shapes", "*", "geo"),
            import("example.com/kit/tools", "*", "tools"),
        ]
    );
}

#[test]
fn a_package_is_named_by_the_end_of_its_path() {
    assert_eq!(bound_with("go", IMPORTS, "tools", 0), [0, 1]);
    assert_eq!(declared_at("go", IMPORTS, "tools", 1), [0]);
    assert_eq!(bound_with("go", IMPORTS, "geo", 0), [0, 1]);
    assert_eq!(bound_with("go", IMPORTS, "fmt", 0), [0, 1]);
    // The rest of the path names nothing.
    assert_eq!(bound_with("go", IMPORTS, "kit", 0), NONE);
    assert_eq!(
        members("go", IMPORTS),
        [
            member("Println", None, Some("fmt")),
            member("Unit", None, Some("geo")),
            member("Hammer", None, Some("tools")),
        ]
    );
}

#[test]
fn a_package_in_a_type_is_the_imported_name() {
    let source = "package main\nimport geo \"example.com/kit/shapes\"\n\
                  var round geo.Circle\n";
    assert_eq!(bound_with("go", source, "geo", 0), [0, 1]);
    assert_eq!(members("go", source), [member("Circle", None, Some("geo"))]);
}

#[test]
fn the_key_of_a_struct_literal_is_a_field_and_text_in_a_string_or_comment_is_no_name() {
    let source = "package main\ntype Point struct{ width int }\n\
                  func run(width int) Point {\n\ttext := \"width\" // width\n\t_ = text\n\t\
                  return Point{width: width}\n}\n";
    assert_eq!(bound_with("go", source, "width", 1), [1, 5]);
    assert_eq!(bound_with("go", source, "width", 2), NONE);
    assert_eq!(bound_with("go", source, "width", 3), NONE);
    assert_eq!(bound_with("go", source, "width", 4), NONE);
}

#[test]
fn the_key_of_a_map_literal_is_a_name() {
    let source = "package main\nconst first = 1\nvar names = map[int]string{first: \"one\"}\n";
    assert_eq!(bound_with("go", source, "first", 0), [0, 1]);
}

#[test]
fn a_package_level_name_is_known_above_its_line() {
    let source = "package main\nfunc run() int { return limit }\nvar limit = 3\n";
    assert_eq!(bound_with("go", source, "limit", 0), [0, 1]);
    assert_eq!(declared_at("go", source, "limit", 0), [1]);
}

#[test]
fn the_blank_name_is_nothing() {
    let source = "package main\nfunc run() {\n\t_, first := two()\n\t_ = first\n}\n";
    assert_eq!(bound_with("go", source, "_", 0), NONE);
}
