use crate::code_index::test_project::{files, leads_to};

#[test]
fn a_rust_path_from_the_crate_root_follows_the_module_tree() {
    let from = "src/report.rs";
    assert_eq!(leads_to("rust", from, "crate"), files(&["src/lib.rs"]));
    assert_eq!(
        leads_to("rust", from, "crate::shapes"),
        files(&["src/shapes/mod.rs"])
    );
    assert_eq!(
        leads_to("rust", from, "crate::shapes::circle"),
        files(&["src/shapes/circle.rs"])
    );
    // A module in a file next to its folder.
    assert_eq!(
        leads_to("rust", from, "crate::tools::hammer"),
        files(&["src/tools/hammer.rs"])
    );
}

#[test]
fn a_rust_path_with_self_and_super_starts_at_the_module_of_the_file() {
    let from = "src/shapes/circle.rs";
    assert_eq!(leads_to("rust", from, "self"), files(&[from]));
    assert_eq!(
        leads_to("rust", from, "super"),
        files(&["src/shapes/mod.rs"])
    );
    assert_eq!(
        leads_to("rust", from, "super::super"),
        files(&["src/lib.rs"])
    );
    assert_eq!(
        leads_to("rust", from, "super::square"),
        files(&["src/shapes/square.rs"])
    );
    assert_eq!(
        leads_to("rust", "src/tools/hammer.rs", "super"),
        files(&["src/tools.rs"])
    );
    assert_eq!(leads_to("rust", "src/lib.rs", "super"), files(&[]));
}

#[test]
fn a_rust_path_that_starts_with_a_module_of_the_file_is_followed() {
    assert_eq!(
        leads_to("rust", "src/lib.rs", "report"),
        files(&["src/report.rs"])
    );
    assert_eq!(
        leads_to("rust", "src/lib.rs", "shapes::circle"),
        files(&["src/shapes/circle.rs"])
    );
}

#[test]
fn a_rust_path_into_a_library_or_to_something_inside_a_file_leads_nowhere() {
    let from = "src/report.rs";
    assert_eq!(leads_to("rust", from, "std::fmt"), files(&[]));
    assert_eq!(
        leads_to("rust", from, "crate::shapes::circle::Circle"),
        files(&[])
    );
}

#[test]
fn a_rust_module_named_with_a_path_attribute_has_the_file_that_names_it_above_it() {
    assert_eq!(
        leads_to("rust", "src/report_checks.rs", "super"),
        files(&["src/report.rs"])
    );
}

#[test]
fn a_rust_path_from_an_inline_module_counts_that_module() {
    let from = "src/report.rs";
    assert_eq!(leads_to("rust", from, "inline/super"), files(&[from]));
    assert_eq!(
        leads_to("rust", from, "inline/super::super"),
        files(&["src/lib.rs"])
    );
    assert_eq!(
        leads_to("rust", from, "inline/crate::shapes"),
        files(&["src/shapes/mod.rs"])
    );
    // Something inside the inline module itself is not a file.
    assert_eq!(leads_to("rust", from, "inline/self"), files(&[]));
}
