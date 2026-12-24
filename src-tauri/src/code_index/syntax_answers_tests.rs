//! Rules of the query files that reach an answer only through a whole
//! project: each with what it finds and with what it must leave alone.

use super::test_sandbox::Sandbox;

const CARGO: (&str, &str) = ("Cargo.toml", "[package]\nname = \"kit\"\n");
const NONE: [&str; 0] = [];

fn usages(files: &[(&str, &str)], file: &str, snippet: &str, word: &str) -> Vec<String> {
    let project = Sandbox::with(files);
    let indexer = project.scanned();
    project.usages(&indexer, file, snippet, word)
}

// --- Imports made while the program runs

#[test]
fn every_form_of_a_dynamic_import_that_names_what_it_takes_is_a_use() {
    let panel = (
        "panel.ts",
        "export function openPanel() {}\nexport default openPanel;\n",
    );
    let forms = [
        (
            "const { openPanel: open } = await import('./panel');\nopen();\n",
            "2:1",
        ),
        (
            "const panel = await import('./panel');\npanel.openPanel();\n",
            "2:7",
        ),
        ("(await import('./panel')).openPanel();\n", "1:27"),
        ("import('./panel').then((m) => m.openPanel());\n", "1:33"),
        ("import('./panel').then(m => m.openPanel());\n", "1:31"),
        (
            "import('./panel').then(({ openPanel }) => openPanel());\n",
            "1:43",
        ),
        (
            "import('./panel').then(({ openPanel: open }) => open());\n",
            "1:49",
        ),
        (
            "const Panel = lazy(() => import('./panel'));\nPanel;\n",
            "2:1",
        ),
        (
            "const Panel = React.lazy(() => import('./panel'));\nPanel;\n",
            "2:1",
        ),
    ];
    for extension in ["ts", "js"] {
        for (text, place) in forms {
            let main = format!("main.{extension}");
            let found = usages(
                &[panel, (&main, text)],
                "panel.ts",
                "openPanel",
                "openPanel",
            );
            let expected = format!("{main}:{place}");
            assert!(found.contains(&expected), "{text:?}: {found:?}");
        }
    }
}

#[test]
fn a_dynamic_import_that_names_nothing_it_takes_is_no_use() {
    let panel = (
        "panel.ts",
        "export function openPanel() {}\nexport default openPanel;\n",
    );
    let forms = [
        // What the promise gives is not looked into.
        "const loading = import('./panel');\nloading.openPanel;\n",
        // Another wrapper may give back anything.
        "const Panel = once(() => import('./panel'));\nPanel;\n",
        // A path that is put together while the program runs.
        "const { openPanel } = await import(folder + '/panel');\nopenPanel();\n",
        // Another file.
        "const { openPanel } = await import('./other');\nconst x = await import('./panel');\n",
    ];
    for text in forms {
        let found = usages(
            &[panel, ("main.ts", text)],
            "panel.ts",
            "openPanel",
            "openPanel",
        );
        let elsewhere: Vec<_> = found
            .iter()
            .filter(|at| at.starts_with("main.ts"))
            .collect();
        let sure = elsewhere.iter().filter(|at| !at.ends_with('?')).count();
        assert_eq!(sure, 0, "{text:?}: {found:?}");
    }
}

// --- TypeScript: keys, private members, types beside values

#[test]
fn a_key_of_an_object_is_a_candidate_for_the_member_of_its_name() {
    let files = [
        (
            "box.ts",
            "export interface Box { total: number; size: number }\n",
        ),
        (
            "main.ts",
            "const total = 1;\nconst a = { total: 2, size: 1 };\nconst b = { total };\n\
             const { total: sum, size } = a;\nconst c = { 'total': 1, [total]: 2 };\n",
        ),
    ];
    assert_eq!(
        usages(&files, "box.ts", "total: number", "total"),
        ["main.ts:2:13 ?", "main.ts:3:13 ?", "main.ts:4:9 ?"]
    );
    assert_eq!(
        usages(&files, "box.ts", "size: number", "size"),
        ["main.ts:2:23 ?", "main.ts:4:21 ?"]
    );
    // The variable is used by the short form and by the computed key, and
    // by no key that only is spelled like it.
    let of_variable = usages(&files, "main.ts", "const total", "total");
    let sure: Vec<_> = of_variable.iter().filter(|at| !at.ends_with('?')).collect();
    assert_eq!(sure, ["main.ts:3:13", "main.ts:5:26"]);
}

#[test]
fn a_private_member_is_found_by_its_name_with_the_hash() {
    let files = [(
        "box.ts",
        "class Box {\n  #size = 1;\n  size = 2;\n  #grow() { return this.#size + this.size; }\n  run() { this.#grow(); }\n}\n",
    )];
    assert_eq!(
        usages(&files, "box.ts", "#size = 1", "#size"),
        ["box.ts:4:25 ?"]
    );
    assert_eq!(
        usages(&files, "box.ts", "  size = 2", "size"),
        ["box.ts:4:38 ?"]
    );
    assert_eq!(
        usages(&files, "box.ts", "#grow()", "#grow"),
        ["box.ts:5:16 ?"]
    );
}

#[test]
fn a_parameter_with_a_modifier_is_a_field_and_one_without_is_not() {
    let project = Sandbox::with(&[(
        "box.ts",
        "class Box {\n  constructor(public size: number, readonly tone: string, plain: number) {}\n  \
         f() { return [this.size, this.tone, this.plain]; }\n}\n",
    )]);
    let indexer = project.scanned();
    let declared =
        |snippet: &str, word: &str| project.declarations(&indexer, "box.ts", snippet, word);
    assert_eq!(declared("this.size", "size"), ["box.ts:2:22 ?"]);
    assert_eq!(declared("this.tone", "tone"), ["box.ts:2:45 ?"]);
    assert_eq!(declared("this.plain", "plain"), NONE);
}

#[test]
fn a_type_and_a_value_of_one_name_are_each_found_where_they_can_stand() {
    let files = [(
        "a.ts",
        "type total = number;\nconst total = 1;\nfunction f(size: total) { return total + size; }\n\
         interface Shape {}\nexport { Shape };\nclass Disc {}\nconst d: Disc = new Disc();\n",
    )];
    let project = Sandbox::with(&files);
    let indexer = project.scanned();
    let declared = |snippet: &str| project.declarations(&indexer, "a.ts", snippet, "total");
    assert_eq!(declared("size: total"), ["a.ts:1:6"]);
    assert_eq!(declared("return total"), ["a.ts:2:7"]);
    // Other files import the type and the value by the one name, so the
    // uses of a name at the top of a file are those of both.
    let both = ["a.ts:3:18", "a.ts:3:34"];
    assert_eq!(usages(&files, "a.ts", "type total", "total"), both);
    assert_eq!(usages(&files, "a.ts", "const total", "total"), both);
    // A name that is only a type is meant wherever it is written, and a
    // class is a type and a value.
    assert_eq!(
        usages(&files, "a.ts", "interface Shape", "Shape"),
        ["a.ts:5:10"]
    );
    assert_eq!(
        usages(&files, "a.ts", "class Disc", "Disc"),
        ["a.ts:7:10", "a.ts:7:21"]
    );
}

// --- Rust

#[test]
fn the_short_form_of_a_rust_field_is_the_variable_and_names_the_field() {
    let lib = "struct Point { width: u8, depth: u8 }\nfn f(width: u8) -> u8 {\n    \
               let point = Point { width, depth: 1 };\n    let Point { depth, .. } = point;\n    \
               depth\n}\n";
    let files = [CARGO, ("src/lib.rs", lib)];
    assert_eq!(
        usages(&files, "src/lib.rs", "struct Point { width", "width"),
        ["src/lib.rs:3:25 ?"]
    );
    assert_eq!(
        usages(&files, "src/lib.rs", "depth: u8", "depth"),
        ["src/lib.rs:3:32 ?", "src/lib.rs:4:17 ?"]
    );
    let of_variable = usages(&files, "src/lib.rs", "f(width", "width");
    assert_eq!(of_variable[0], "src/lib.rs:3:25");
}

// --- Rust: the arguments of a macro

#[test]
fn a_path_in_a_macro_call_is_read_like_one_outside() {
    let files = [
        CARGO,
        ("src/lib.rs", "pub mod shapes;\nmod user;\n"),
        (
            "src/shapes.rs",
            "pub mod circle;\npub const SIDES: u8 = 1;\n",
        ),
        ("src/shapes/circle.rs", "pub fn unit() -> u8 { 1 }\n"),
        (
            "src/user.rs",
            "use crate::shapes;\nfn f() {\n    assert_eq!(crate::shapes::circle::unit(), 1);\n    \
             assert_eq!(super::shapes::SIDES, shapes::SIDES);\n    \
             assert!(other::circle::unit() == unit());\n    crate::shapes::circle::unit();\n}\n",
        ),
    ];
    assert_eq!(
        usages(&files, "src/shapes/circle.rs", "unit", "unit"),
        ["src/user.rs:3:39", "src/user.rs:6:28"]
    );
    assert_eq!(
        usages(&files, "src/shapes.rs", "SIDES", "SIDES"),
        ["src/user.rs:4:31", "src/user.rs:4:46"]
    );
}

#[test]
fn a_name_in_the_braces_of_a_format_string_is_a_use() {
    let lib = "fn f(out: &mut String) {\n    let name = 1;\n    let count = 2;\n    \
               println!(\"{name:?} {count:>8}\");\n    write!(out, \"{}: {name}\", count);\n    \
               log(format!(r#\"{name}\"#));\n    assert!(count > 0, \"{count} of {name}\");\n}\n";
    let files = [CARGO, ("src/lib.rs", lib)];
    assert_eq!(
        usages(&files, "src/lib.rs", "let name", "name"),
        [
            "src/lib.rs:4:16",
            "src/lib.rs:5:23",
            "src/lib.rs:6:21",
            "src/lib.rs:7:37"
        ]
    );
    assert_eq!(
        usages(&files, "src/lib.rs", "let count", "count"),
        [
            "src/lib.rs:4:25",
            "src/lib.rs:5:31",
            "src/lib.rs:7:13",
            "src/lib.rs:7:26"
        ]
    );
}

#[test]
fn text_that_only_looks_like_a_format_argument_is_no_use() {
    let lib = "fn f() {\n    let name = 1;\n    println!(\"{{name}} {0} {} {:?} {name.len} { name }\", name);\n    \
               let text = \"{name}\";\n    let list = vec![\"{name}\"];\n    \
               let value = json!({ \"key\": \"{name}\" });\n    call(\"{name}\");\n}\n";
    let files = [CARGO, ("src/lib.rs", lib)];
    assert_eq!(
        usages(&files, "src/lib.rs", "let name", "name"),
        ["src/lib.rs:3:58"]
    );
}

#[test]
fn a_field_in_a_macro_call_is_a_member_and_a_name_with_a_type_is_not() {
    let lib = "struct Point { width: u8 }\nfn f(width: u8, depth: u8) {\n    \
               assert_eq!(make(), Point { width: 3, depth });\n    \
               info!(width: \"x\", \"{}\", width);\n    drop(depth);\n}\n";
    let files = [CARGO, ("src/lib.rs", lib)];
    assert_eq!(
        usages(&files, "src/lib.rs", "f(width", "width"),
        ["src/lib.rs:4:29"]
    );
    assert_eq!(
        usages(&files, "src/lib.rs", "struct Point { width", "width"),
        ["src/lib.rs:3:32 ?", "src/lib.rs:4:11 ?"]
    );
    // The short form of a field reads the variable.
    assert_eq!(
        usages(&files, "src/lib.rs", "depth: u8", "depth"),
        ["src/lib.rs:3:42", "src/lib.rs:5:10"]
    );
}

#[test]
fn the_parameters_of_a_closure_in_a_macro_call_are_its_own() {
    let lib = "fn f(a: Option<u8>, r: u8, k: u8) {\n    assert_eq!(a.map(|r| r + 1), None);\n    \
               assert_eq!(pairs.map(|(k, v)| k + v), fold(0, move |sum, r| sum + r));\n    \
               assert_eq!(r | k, 0);\n}\n";
    let files = [CARGO, ("src/lib.rs", lib)];
    // The parameters of the function are used where no closure has the name.
    assert_eq!(
        usages(&files, "src/lib.rs", "r: u8", "r"),
        ["src/lib.rs:4:16"]
    );
    assert_eq!(
        usages(&files, "src/lib.rs", "k: u8", "k"),
        ["src/lib.rs:4:20"]
    );
    assert_eq!(
        usages(&files, "src/lib.rs", "|r| r", "r"),
        ["src/lib.rs:2:26"]
    );
    assert_eq!(
        usages(&files, "src/lib.rs", "(k, v)", "k"),
        ["src/lib.rs:3:35"]
    );
    assert_eq!(
        usages(&files, "src/lib.rs", "|sum, r|", "r"),
        ["src/lib.rs:3:71"]
    );
}

// --- Python

#[test]
fn a_python_path_of_any_length_may_be_a_module_and_an_object_is_none() {
    let files = [
        ("a/__init__.py", ""),
        ("a/b/__init__.py", ""),
        ("a/b/c.py", "def total():\n    pass\n"),
        (
            "main.py",
            "import a.b.c\n\nclass K:\n    def m(self):\n        a.b.c.total()\n        \
             self.a.b.c.total()\n        a.b().c.total()\n",
        ),
    ];
    assert_eq!(
        usages(&files, "a/b/c.py", "total", "total"),
        ["main.py:5:15"]
    );
}

#[test]
fn a_python_class_attribute_is_known_below_its_line_and_not_in_its_own_value() {
    let files = [(
        "main.py",
        "limit = 1\n\nclass K:\n    limit = limit + 1\n    double = limit * 2\n    limit = limit + double\n",
    )];
    assert_eq!(
        usages(&files, "main.py", "limit = 1", "limit"),
        ["main.py:4:13"]
    );
    assert_eq!(
        usages(&files, "main.py", "    limit = limit + 1", "limit")
            .iter()
            .filter(|at| !at.ends_with('?'))
            .collect::<Vec<_>>(),
        ["main.py:5:14", "main.py:6:5", "main.py:6:13"]
    );
}

// --- Go

#[test]
fn a_key_in_a_go_map_literal_is_a_variable_and_one_in_a_struct_literal_a_field() {
    let files = [
        ("go.mod", "module example.com/kit\n"),
        (
            "a.go",
            "package a\n\ntype Point struct{ total int }\ntype Totals map[int]int\n\n\
             func f(total int) {\n\t_ = map[string]map[int]int{\"a\": {total: 1}}\n\t\
             _ = []map[int]int{{total: 1}}\n\t_ = Totals{total: 1}\n\t\
             _ = map[int]int{total: 1}\n\t_ = Point{total: 1}\n\t\
             _ = []Point{{total: 1}}\n\t_ = map[string]Point{\"a\": {total: 1}}\n}\n",
        ),
    ];
    assert_eq!(
        usages(&files, "a.go", "f(total", "total"),
        ["a.go:7:35", "a.go:8:21", "a.go:9:13", "a.go:10:18"]
    );
    assert_eq!(
        usages(&files, "a.go", "struct{ total", "total"),
        ["a.go:11:12 ?", "a.go:12:15 ?", "a.go:13:29 ?"]
    );
}
