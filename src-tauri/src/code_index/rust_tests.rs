//! Rust read from source text: which occurrences of a word mean the same
//! name, what a file imports and what it declares for others.

use super::link_tests::{
    declared, import, imports, member, members, passed_on, symbols, top_level,
};
use super::tests::{bound_with, declared_at, NONE};

#[test]
fn a_later_let_shadows_an_earlier_one_from_there_on() {
    let source = "fn run() {\n    let total = 1;\n    let total = total + 1;\n    \
                  print(total);\n}\n";
    assert_eq!(bound_with("rs", source, "total", 0), [0, 2]);
    assert_eq!(bound_with("rs", source, "total", 1), [1, 3]);
}

#[test]
fn let_patterns_declare_their_names() {
    let source = "fn read(pair: (i32, i32), point: Point) -> i32 {\n    \
                  let (left, right) = pair;\n    let Point { width, y: height } = point;\n    \
                  let ref kept = left;\n    let mut count = right;\n    \
                  count += width + height + *kept;\n    count\n}\n";
    for word in ["left", "right", "width", "height", "kept"] {
        assert_eq!(bound_with("rs", source, word, 1), [0, 1], "{word}");
        assert_eq!(declared_at("rs", source, word, 1), [0], "{word}");
    }
    assert_eq!(bound_with("rs", source, "count", 0), [0, 1, 2]);
}

#[test]
fn match_arms_and_conditions_with_let_declare_their_names() {
    let source = "fn pick(value: Option<i32>, queue: &mut Vec<i32>) -> i32 {\n    \
                  match value {\n        Some(inner) if inner > 0 => inner,\n        \
                  None => 0,\n    };\n    \
                  if let Some(value) = value {\n        return value;\n    }\n    \
                  while let Some(next) = queue.pop() {\n        print(next);\n    }\n    0\n}\n";
    assert_eq!(bound_with("rs", source, "inner", 0), [0, 1, 2]);
    // The value that is taken apart is still the outer one.
    assert_eq!(bound_with("rs", source, "value", 0), [0, 1, 3]);
    assert_eq!(bound_with("rs", source, "value", 2), [2, 4]);
    assert_eq!(bound_with("rs", source, "next", 0), [0, 1]);
    // A pattern that names a variant declares nothing.
    assert_eq!(declared_at("rs", source, "None", 0), NONE);
}

#[test]
fn function_and_closure_parameters_are_declared() {
    let source = "fn apply(factor: i32) -> i32 {\n    \
                  let scale = |item: i32, extra| item * factor + extra;\n    scale(1, 2)\n}\n";
    for word in ["factor", "item", "extra", "scale"] {
        assert_eq!(bound_with("rs", source, word, 1), [0, 1], "{word}");
        assert_eq!(declared_at("rs", source, word, 1), [0], "{word}");
    }
}

#[test]
fn a_for_loop_declares_its_pattern_for_the_body() {
    let source = "fn run(entry: Vec<i32>) {\n    for entry in entry.iter() {\n        \
                  print(entry);\n    }\n}\n";
    assert_eq!(bound_with("rs", source, "entry", 0), [0, 2]);
    assert_eq!(bound_with("rs", source, "entry", 1), [1, 3]);
}

#[test]
fn lifetimes_and_type_parameters_are_not_value_names() {
    let source = "fn keep<'item, Kind: Clone>(item: &'item Kind) -> &'item Kind {\n    \
                  let copy: Kind = item.clone();\n    item\n}\n";
    assert_eq!(bound_with("rs", source, "item", 1), [1, 4, 5]);
    assert_eq!(bound_with("rs", source, "item", 0), NONE);
    assert_eq!(bound_with("rs", source, "item", 2), NONE);
    assert_eq!(bound_with("rs", source, "Kind", 0), [0, 1, 2, 3]);
    assert_eq!(declared_at("rs", source, "Kind", 3), [0]);
}

const ITEMS: &str = "fn outer() -> i32 {\n    let first = helper();\n    \
                     fn helper() -> i32 { LIMIT }\n    const LIMIT: i32 = 1;\n    first\n}\n\
                     struct Shape;\nenum Tone { Dark }\ntrait Draw { fn draw(&self); }\n\
                     type Alias = Shape;\nstatic COUNT: i32 = 0;\nconst MAX: i32 = 2;\n\
                     mod nested { pub fn inside() {} }\nmacro_rules! shout { () => {}; }\n\
                     fn uses(shape: Shape, tone: Tone, alias: Alias) -> i32 { shout!(); COUNT }\n";

#[test]
fn an_item_is_known_in_its_whole_block_also_above_its_line() {
    assert_eq!(bound_with("rs", ITEMS, "helper", 0), [0, 1]);
    assert_eq!(declared_at("rs", ITEMS, "helper", 0), [1]);
    assert_eq!(declared_at("rs", ITEMS, "LIMIT", 0), [1]);
    assert_eq!(bound_with("rs", ITEMS, "Shape", 0), [0, 1, 2]);
    assert_eq!(bound_with("rs", ITEMS, "Tone", 0), [0, 1]);
    assert_eq!(bound_with("rs", ITEMS, "Alias", 0), [0, 1]);
    assert_eq!(bound_with("rs", ITEMS, "COUNT", 0), [0, 1]);
    assert_eq!(bound_with("rs", ITEMS, "shout", 0), [0, 1]);
}

#[test]
fn every_kind_of_item_at_the_top_of_a_file_can_be_reached_from_others() {
    assert_eq!(
        top_level("rs", ITEMS),
        [
            declared("outer", "function", true),
            declared("Shape", "struct", true),
            declared("Tone", "enum", true),
            declared("Draw", "trait", true),
            declared("Alias", "type", true),
            declared("COUNT", "static", true),
            declared("MAX", "constant", true),
            declared("nested", "module", true),
            declared("shout", "macro", true),
            declared("uses", "function", true),
        ]
    );
}

#[test]
fn methods_fields_and_variants_are_members_and_not_names() {
    let source = "fn area() -> i32 { 1 }\nstruct Shape { side: i32 }\nenum Tone { Dark }\n\
                  impl Shape {\n    fn area(&self) -> i32 { area() + self.side }\n    \
                  const SIDES: i32 = 4;\n    fn tone() -> Tone { Tone::Dark }\n}\n";
    // The method is not what a bare `area()` inside the impl calls.
    assert_eq!(bound_with("rs", source, "area", 0), [0, 2]);
    assert_eq!(bound_with("rs", source, "area", 1), NONE);
    assert_eq!(
        members("rs", source),
        [
            member("side", Some("field"), None),
            member("Dark", Some("variant"), None),
            member("area", Some("method"), None),
            member("side", None, None),
            member("SIDES", Some("constant"), None),
            member("tone", Some("method"), None),
            member("Dark", None, Some("Tone")),
        ]
    );
}

#[test]
fn every_form_of_use_is_read() {
    let source = "use crate::shapes::circle::Circle;\n\
                  use crate::shapes::{square::Square as Quad, SIDES};\n\
                  use super::tools::{self, hammer};\nuse self::local::thing;\n\
                  use std::fmt::*;\nmod report;\n";
    // The last part of a path may be a module or something in one, so it is
    // read both ways.
    assert_eq!(
        imports("rs", source),
        [
            import("crate::shapes::circle::Circle", "*", "Circle"),
            import("crate::shapes::circle", "Circle", "Circle"),
            import("crate::shapes::square::Square", "*", "Quad"),
            import("crate::shapes::square", "Square", "Quad"),
            import("crate::shapes::SIDES", "*", "SIDES"),
            import("crate::shapes", "SIDES", "SIDES"),
            import("super::tools", "*", "tools"),
            import("super::tools::hammer", "*", "hammer"),
            import("super::tools", "hammer", "hammer"),
            import("self::local::thing", "*", "thing"),
            import("self::local", "thing", "thing"),
            import("report", "*", "report"),
        ]
    );
    for word in ["Circle", "Quad", "SIDES", "hammer", "thing", "report"] {
        assert_eq!(declared_at("rs", source, word, 0), [0], "{word}");
    }
    // The parts of a path in between name no variable.
    assert_eq!(bound_with("rs", source, "square", 0), NONE);
    assert_eq!(bound_with("rs", source, "local", 0), NONE);
}

#[test]
fn a_use_inside_an_inline_module_says_which_module_it_stands_in() {
    let source = "fn helper() {}\nmod checks {\n    use super::helper;\n}\n";
    assert_eq!(
        imports("rs", source),
        [
            import("checks/super::helper", "*", "helper"),
            import("checks/super", "helper", "helper"),
        ]
    );
}

#[test]
fn a_public_use_is_marked_as_passed_on() {
    let source = "pub use self::circle::Circle;\nuse self::square::Square;\n";
    assert_eq!(
        top_level("rs", source),
        [
            declared("Circle", "import", true),
            declared("Square", "import", false),
        ]
    );
}

#[test]
fn a_path_in_front_of_a_name_is_kept_with_it() {
    let source = "fn run() -> usize {\n    crate::shapes::SIDES + super::extra()\n}\n";
    let symbols = symbols("rs", source);
    let paths: Vec<(&str, &str)> = symbols
        .members()
        .iter()
        .filter_map(|member| Some((&source[member.range.clone()], &source[member.path.clone()?])))
        .collect();
    let expected = [
        ("shapes", "crate"),
        ("SIDES", "crate::shapes"),
        ("extra", "super"),
    ];
    assert_eq!(paths, expected);
}

#[test]
fn names_in_a_macro_call_are_read_and_members_in_it_are_not_names() {
    let source = "fn show(total: i32, shape: Shape) {\n    \
                  println!(\"total {}\", total, shape.total);\n}\n";
    assert_eq!(bound_with("rs", source, "total", 0), [0, 2]);
    assert_eq!(bound_with("rs", source, "total", 1), NONE);
    assert_eq!(bound_with("rs", source, "total", 3), NONE);
}

#[test]
fn text_in_strings_and_comments_is_no_name() {
    let source = "fn run() {\n    let name = 1; // name here\n    let text = \"name\";\n    \
                  print(name);\n}\n";
    assert_eq!(bound_with("rs", source, "name", 0), [0, 3]);
}

#[test]
fn a_public_glob_use_passes_every_name_on() {
    let source = "pub use self::circle::*;\nuse self::square::*;\n";
    assert_eq!(
        symbols("rs", source).exports(),
        [passed_on("*", "self::circle", "*")]
    );
    assert_eq!(imports("rs", source), []);
}

#[test]
fn a_block_keeps_its_names_to_itself() {
    let source = "fn run() {\n    {\n        let inner = 1;\n        print(inner);\n    }\n    \
                  print(inner);\n}\n";
    assert_eq!(bound_with("rs", source, "inner", 0), [0, 1]);
    assert_eq!(declared_at("rs", source, "inner", 2), NONE);
}
