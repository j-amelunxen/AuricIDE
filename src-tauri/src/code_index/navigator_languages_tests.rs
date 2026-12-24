//! Questions that leave the open file in Python, Rust, Go and CommonJS, asked
//! of the fixture project of each. A location is spelled as (path in the
//! project, line, the name at its column, candidate); the first line of a file
//! stands for the file as a whole and has no name.

use super::project_tests::{at, candidate, Asked};
use crate::code_index::test_project::TestProject;

fn top_of(path: &str) -> (String, usize, String, bool) {
    at(path, 1, "")
}

// --- Python

const PY_MAIN: &str = "app/main.py";
const PY_CIRCLE: &str = "app/shapes/circle.py";

#[test]
fn a_python_import_leads_to_the_declaration() {
    let asked = Asked::scanned_in("python");
    assert_eq!(
        asked.declarations(PY_MAIN, "disc = Circle(2)", "Circle"),
        [at(PY_CIRCLE, 8, "Circle")]
    );
    assert_eq!(
        asked.declarations(PY_MAIN, "circle_area(2)", "circle_area"),
        [at(PY_CIRCLE, 4, "area")]
    );
    // From the source root `src`.
    assert_eq!(
        asked.declarations(PY_MAIN, "double(side_count())", "double"),
        [at("src/helpers.py", 1, "double")]
    );
}

#[test]
fn a_python_name_passed_on_by_a_package_is_followed() {
    let asked = Asked::scanned_in("python");
    // `app/shapes/__init__.py` imports `Circle` and so hands it on.
    assert_eq!(
        asked.declarations(PY_MAIN, "other = Round(3)", "Round"),
        [at(PY_CIRCLE, 8, "Circle")]
    );
    // It hands on every name of `square` with a star import.
    assert_eq!(
        asked.declarations(PY_MAIN, "double(side_count())", "side_count"),
        [at("app/shapes/square.py", 1, "side_count")]
    );
}

#[test]
fn a_python_module_taken_by_name_is_a_file_and_its_members_are_followed() {
    let asked = Asked::scanned_in("python");
    assert_eq!(
        asked.declarations(PY_MAIN, "circle.area(1)", "circle"),
        [top_of(PY_CIRCLE)]
    );
    assert_eq!(
        asked.declarations(PY_MAIN, "circle.area(1)", "area"),
        [at(PY_CIRCLE, 4, "area")]
    );
    assert_eq!(
        asked.declarations(PY_MAIN, "round_shapes.PI", "PI"),
        [at(PY_CIRCLE, 1, "PI")]
    );
    // A relative import of a module of the same package.
    assert_eq!(
        asked.declarations(PY_MAIN, " settings.LIMIT", "LIMIT"),
        [at("app/settings.py", 1, "LIMIT")]
    );
}

#[test]
fn a_python_dotted_module_path_is_followed() {
    let asked = Asked::scanned_in("python");
    assert_eq!(
        asked.declarations(PY_MAIN, "app.settings.LIMIT", "app"),
        [top_of("app/__init__.py")]
    );
    assert_eq!(
        asked.declarations(PY_MAIN, "app.settings.LIMIT", "settings"),
        [top_of("app/settings.py")]
    );
    assert_eq!(
        asked.declarations(PY_MAIN, "app.settings.LIMIT", "LIMIT"),
        [at("app/settings.py", 1, "LIMIT")]
    );
}

#[test]
fn a_python_attribute_goes_by_name() {
    let asked = Asked::scanned_in("python");
    assert_eq!(
        asked.declarations(PY_MAIN, "disc.total", "total"),
        [candidate(PY_CIRCLE, 13, "total")]
    );
}

#[test]
fn a_python_import_of_something_outside_the_project_stays_where_it_is() {
    let asked = Asked::scanned_in("python");
    assert_eq!(
        asked.declarations(PY_MAIN, "os.getcwd()", "os"),
        [at(PY_MAIN, 1, "os")]
    );
    assert_eq!(
        asked.declarations(PY_MAIN, "nothing, other", "nothing"),
        [at(PY_MAIN, 8, "nothing")]
    );
}

#[test]
fn the_uses_of_a_python_name_are_found_in_the_files_that_import_it() {
    let asked = Asked::scanned_in("python");
    assert_eq!(
        asked.usages(PY_CIRCLE, "class Circle", "Circle"),
        [at(PY_MAIN, 15, "Circle"), at(PY_MAIN, 16, "Round")]
    );
    assert_eq!(
        asked.usages(PY_CIRCLE, "def area(radius)", "area"),
        [
            at(PY_MAIN, 17, "circle_area"),
            at(PY_MAIN, 17, "area"),
            at(PY_CIRCLE, 16, "area"),
        ]
    );
    // Through the dotted path `app.settings`, without an import of the name.
    assert_eq!(
        asked.usages("app/settings.py", "LIMIT = 10", "LIMIT"),
        [at(PY_MAIN, 18, "LIMIT"), at(PY_MAIN, 18, "LIMIT")]
    );
}

#[test]
fn the_uses_are_the_same_whether_the_importing_file_is_open_or_not() {
    // A package with a module and a function that are spelled the same, so
    // `from kit import tool` can be read as either.
    let project = TestProject::copy_of("python");
    project.write("kit/__init__.py", "def tool():\n    return 1\n");
    project.write("kit/tool.py", "def helper():\n    return 2\n");
    project.write(
        "app/builder.py",
        "import kit\nfrom kit import tool\n\n\ndef build():\n    return tool() + kit.tool()\n",
    );
    let indexer = project.scanned();
    let asked = Asked { project, indexer };
    let expected = [
        at("app/builder.py", 6, "tool"),
        at("app/builder.py", 6, "tool"),
    ];
    // Asked at the declaration, the importing file is read from disk.
    assert_eq!(
        asked.usages("kit/__init__.py", "def tool", "tool"),
        expected
    );
    // Asked in the importing file, it is the editor's text.
    assert_eq!(
        asked.usages("app/builder.py", "kit.tool()", "tool"),
        expected
    );
}

#[test]
fn the_uses_of_a_python_method_go_by_name() {
    let asked = Asked::scanned_in("python");
    assert_eq!(
        asked.usages(PY_CIRCLE, "def area(self)", "area"),
        [candidate(PY_MAIN, 17, "area")]
    );
}

// --- Rust

const RS_LIB: &str = "src/lib.rs";
const RS_REPORT: &str = "src/report.rs";
const RS_CIRCLE: &str = "src/shapes/circle.rs";
const RS_SHAPES: &str = "src/shapes/mod.rs";
const RS_SQUARE: &str = "src/shapes/square.rs";

#[test]
fn a_rust_use_leads_to_the_item() {
    let asked = Asked::scanned_in("rust");
    assert_eq!(
        asked.declarations(RS_REPORT, "render(circle: &Circle)", "Circle"),
        [at(RS_CIRCLE, 1, "Circle")]
    );
    assert_eq!(
        asked.declarations(RS_REPORT, "circle.area(), SIDES", "SIDES"),
        [at(RS_SHAPES, 6, "SIDES")]
    );
}

#[test]
fn a_rust_name_passed_on_with_pub_use_is_followed() {
    let asked = Asked::scanned_in("rust");
    // `shapes/mod.rs` says `pub use self::square::Square`.
    assert_eq!(
        asked.declarations(RS_REPORT, "quad: Quad", "Quad"),
        [at(RS_SQUARE, 3, "Square")]
    );
    // `lib.rs` says `pub use shapes::circle::Circle`.
    assert_eq!(
        asked.declarations(RS_REPORT, "disc: Disc", "Disc"),
        [at(RS_CIRCLE, 1, "Circle")]
    );
}

#[test]
fn a_rust_module_is_its_file_and_a_path_through_it_is_followed() {
    let asked = Asked::scanned_in("rust");
    assert_eq!(
        asked.declarations(RS_LIB, "mod report;", "report"),
        [top_of(RS_REPORT)]
    );
    assert_eq!(
        asked.declarations(RS_LIB, "report::render(", "render"),
        [at(RS_REPORT, 5, "render")]
    );
    // `use super::circle::{self, Circle}` names the module `circle`.
    assert_eq!(
        asked.declarations(RS_SQUARE, "circle::unit()", "unit"),
        [at(RS_CIRCLE, 15, "unit")]
    );
    // A path written out where it is used.
    assert_eq!(
        asked.declarations(RS_CIRCLE, "super::SIDES as f64", "SIDES"),
        [at(RS_SHAPES, 6, "SIDES")]
    );
    assert_eq!(
        asked.declarations("src/tools/hammer.rs", "crate::shapes::SIDES", "shapes"),
        [top_of(RS_SHAPES)]
    );
}

#[test]
fn a_rust_use_in_a_module_with_a_path_attribute_or_in_an_inline_module_is_followed() {
    let asked = Asked::scanned_in("rust");
    assert_eq!(
        asked.declarations("src/report_checks.rs", "use super::render", "render"),
        [at(RS_REPORT, 5, "render")]
    );
    assert_eq!(
        asked.declarations(RS_REPORT, "render(circle) +", "render"),
        [at(RS_REPORT, 5, "render")]
    );
}

#[test]
fn a_rust_glob_or_library_import_leads_nowhere() {
    let asked = Asked::scanned_in("rust");
    // `use crate::shapes::*` declares nothing, so the name goes by spelling.
    assert_eq!(
        asked.declarations("src/report_checks.rs", "&SIDES.to_string()", "SIDES"),
        [candidate(RS_SHAPES, 6, "SIDES")]
    );
    assert_eq!(
        asked.declarations(RS_REPORT, "use std::fmt::Write", "Write"),
        [at(RS_REPORT, 3, "Write")]
    );
}

#[test]
fn a_rust_method_or_field_goes_by_name() {
    let asked = Asked::scanned_in("rust");
    assert_eq!(
        asked.declarations(RS_REPORT, "circle.area()", "area"),
        [candidate(RS_CIRCLE, 10, "area")]
    );
    assert_eq!(
        asked.declarations(RS_SQUARE, "unit.radius", "radius"),
        [candidate(RS_CIRCLE, 2, "radius")]
    );
}

#[test]
fn the_uses_of_a_rust_item_are_found_through_uses_and_paths() {
    let asked = Asked::scanned_in("rust");
    assert_eq!(
        asked.usages(RS_REPORT, "pub fn render", "render"),
        [
            at(RS_LIB, 8, "render"),
            at(RS_REPORT, 19, "render"),
            at(RS_REPORT, 19, "render"),
            at("src/report_checks.rs", 6, "render"),
        ]
    );
    assert_eq!(
        asked.usages(RS_SHAPES, "pub const SIDES", "SIDES"),
        [
            at(RS_REPORT, 7, "SIDES"),
            // Behind `use crate::shapes::*`.
            candidate("src/report_checks.rs", 7, "SIDES"),
            at(RS_CIRCLE, 11, "SIDES"),
            at("src/tools/hammer.rs", 2, "SIDES"),
        ]
    );
}

// --- Go

const GO_MAIN: &str = "main.go";
const GO_CIRCLE: &str = "shapes/circle.go";
const GO_MATH: &str = "shapes/math.go";

#[test]
fn a_go_name_of_the_same_package_is_found_in_the_file_next_door() {
    let asked = Asked::scanned_in("go");
    assert_eq!(
        asked.declarations(GO_CIRCLE, "square(c.Radius)", "square"),
        [at(GO_MATH, 3, "square")]
    );
    assert_eq!(
        asked.declarations(GO_MATH, "func Unit() Circle", "Circle"),
        [at(GO_CIRCLE, 5, "Circle")]
    );
}

#[test]
fn a_go_package_is_the_files_of_its_folder() {
    let asked = Asked::scanned_in("go");
    assert_eq!(
        asked.declarations(GO_MAIN, "shapes.Unit()", "shapes"),
        [top_of(GO_CIRCLE), top_of(GO_MATH)]
    );
    assert_eq!(
        asked.declarations(GO_MAIN, "shapes.Unit()", "Unit"),
        [at(GO_MATH, 7, "Unit")]
    );
    assert_eq!(
        asked.declarations(GO_MAIN, "shapes.Pi", "Pi"),
        [at(GO_CIRCLE, 3, "Pi")]
    );
    // Under a name of its own, and in a type.
    assert_eq!(
        asked.declarations(GO_MAIN, "geo.Circle", "Circle"),
        [at(GO_CIRCLE, 5, "Circle")]
    );
}

#[test]
fn a_go_package_outside_the_module_leads_nowhere() {
    let asked = Asked::scanned_in("go");
    assert_eq!(asked.declarations(GO_MAIN, "fmt.Println", "Println"), []);
    assert_eq!(asked.declarations(GO_MAIN, "lib.Thing", "Thing"), []);
    assert_eq!(
        asked.declarations(GO_MAIN, "fmt.Println", "fmt"),
        [at(GO_MAIN, 4, "fmt")]
    );
}

#[test]
fn a_go_method_goes_by_name() {
    let asked = Asked::scanned_in("go");
    assert_eq!(
        asked.declarations(GO_MAIN, "round.Area()", "Area"),
        [candidate(GO_CIRCLE, 9, "Area")]
    );
}

#[test]
fn the_uses_of_a_go_name_are_found_in_its_package_and_in_importers() {
    let asked = Asked::scanned_in("go");
    assert_eq!(
        asked.usages(GO_MATH, "func square", "square"),
        [
            at(GO_CIRCLE, 10, "square"),
            at("shapes/math_test.go", 4, "square")
        ]
    );
    assert_eq!(
        asked.usages(GO_MATH, "func Unit", "Unit"),
        [at(GO_MAIN, 12, "Unit")]
    );
    // Asked from a use in another file of the package.
    assert_eq!(
        asked.usages(GO_MATH, "func Unit() Circle", "Circle"),
        [
            at(GO_MAIN, 13, "Circle"),
            at(GO_CIRCLE, 9, "Circle"),
            at(GO_MATH, 7, "Circle"),
            at(GO_MATH, 8, "Circle"),
        ]
    );
}

#[test]
fn a_go_file_that_joins_a_package_is_among_what_its_importers_lead_to() {
    let asked = Asked::scanned_in("go");
    asked.project.write(
        "shapes/extra.go",
        "package shapes\n\nfunc Extra() int {\n\treturn 1\n}\n",
    );
    let extra = asked.project.path("shapes/extra.go");
    asked.indexer.apply_changes(std::slice::from_ref(&extra));
    let importers = asked.indexer.project().index().importers_of(&extra);
    let mut importers: Vec<String> = importers
        .unwrap()
        .into_iter()
        .filter_map(|stored| stored.link.local_name)
        .collect();
    importers.sort();
    assert_eq!(importers, ["geo", "shapes"]);
}

// --- CommonJS

#[test]
fn a_require_leads_to_what_the_other_file_exports() {
    let asked = Asked::scanned_in("commonjs");
    assert_eq!(
        asked.declarations("main.js", "hammer(cutter", "hammer"),
        [at("tools.js", 1, "hammer")]
    );
    assert_eq!(
        asked.declarations("main.js", "hammer(cutter", "cutter"),
        [at("tools.js", 2, "saw")]
    );
    assert_eq!(
        asked.declarations("main.js", "tools.level()", "tools"),
        [top_of("tools.js")]
    );
    assert_eq!(
        asked.declarations("main.js", "tools.level()", "level"),
        [at("tools.js", 4, "level")]
    );
}

#[test]
fn the_uses_of_a_commonjs_export_are_found_where_it_is_required() {
    let asked = Asked::scanned_in("commonjs");
    assert_eq!(
        asked.usages("tools.js", "function hammer", "hammer"),
        [at("main.js", 4, "hammer"), at("tools.js", 3, "hammer")]
    );
    assert_eq!(
        asked.usages("tools.js", "exports.level", "level"),
        [at("main.js", 4, "level")]
    );
}
