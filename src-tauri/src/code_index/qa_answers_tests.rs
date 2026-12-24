//! QA: small projects with one construct each, compared with what the
//! compiler of the language would say.

use super::test_sandbox::Sandbox;

const CARGO: (&str, &str) = ("Cargo.toml", "[package]\nname = \"kit\"\n");

// --- TypeScript

#[test]
fn a_dynamic_import_is_a_use() {
    let project = Sandbox::with(&[
        ("panel.ts", "export function openPanel() {}\n"),
        (
            "main.ts",
            "async function f() {\n  const { openPanel } = await import('./panel');\n  openPanel();\n}\n",
        ),
        (
            "lazy.ts",
            "const Panel = lazy(() => import('./panel').then((m) => m.openPanel));\n",
        ),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "panel.ts", "openPanel", "openPanel");
    assert!(
        found.iter().any(|at| at.starts_with("main.ts:3:3")),
        "{found:?}"
    );
}

#[test]
fn a_dynamic_import_leads_to_the_declaration() {
    let project = Sandbox::with(&[
        ("panel.ts", "export function openPanel() {}\n"),
        (
            "main.ts",
            "async function f() {\n  const { openPanel } = await import('./panel');\n  openPanel();\n}\n",
        ),
    ]);
    let indexer = project.scanned();
    let found = project.declarations(&indexer, "main.ts", "openPanel();", "openPanel");
    assert_eq!(found, ["panel.ts:1:17"]);
}

/// The contract marks "a name whose import could not be followed" as a
/// candidate. Declarations do that; usages leave the place out.
#[test]
fn a_use_behind_an_import_that_cannot_be_followed_is_a_candidate() {
    let project = Sandbox::with(&[
        ("packages/lib/package.json", "{\"name\":\"@acme/lib\"}"),
        (
            "packages/lib/src/index.ts",
            "export function greetAll() {}\n",
        ),
        (
            "packages/app/src/main.ts",
            "import { greetAll } from '@acme/lib';\ngreetAll();\n",
        ),
    ]);
    let indexer = project.scanned();
    let declared = project.declarations(
        &indexer,
        "packages/app/src/main.ts",
        "greetAll();",
        "greetAll",
    );
    assert_eq!(declared, ["packages/lib/src/index.ts:1:17 ?"]);
    let found = project.usages(
        &indexer,
        "packages/lib/src/index.ts",
        "greetAll",
        "greetAll",
    );
    assert_eq!(found, ["packages/app/src/main.ts:2:1 ?"]);
}

#[test]
fn a_private_member_is_a_name() {
    let project = Sandbox::with(&[(
        "box.ts",
        "class Box {\n  #size = 1;\n  grow() { return this.#size; }\n}\n",
    )]);
    let indexer = project.scanned();
    let found = project.declarations(&indexer, "box.ts", "this.#size", "#size");
    assert_eq!(found, ["box.ts:2:3 ?"]);
}

#[test]
fn a_parameter_property_declares_a_member() {
    let project = Sandbox::with(&[(
        "box.ts",
        "class Box {\n  constructor(private readonly size: number) {}\n  grow() { return this.size; }\n}\n",
    )]);
    let indexer = project.scanned();
    let found = project.declarations(&indexer, "box.ts", "this.size", "size");
    assert_eq!(found, ["box.ts:2:32 ?"]);
}

#[test]
fn a_type_and_a_parameter_of_one_name_are_two_things() {
    let project = Sandbox::with(&[(
        "a.ts",
        "type total = number;\nfunction f(total: total) { return total; }\n",
    )]);
    let indexer = project.scanned();
    let found = project.declarations(&indexer, "a.ts", ": total)", "total");
    assert_eq!(found, ["a.ts:1:6"]);
}

#[test]
fn re_exports_in_a_circle_end_and_still_find_the_name() {
    let project = Sandbox::with(&[
        (
            "a.ts",
            "export * from './b';\nexport { gone } from './b';\n",
        ),
        (
            "b.ts",
            "export * from './a';\nexport { gone } from './a';\nexport const here = 1;\n",
        ),
        ("c.ts", "import { here, gone } from './a';\nhere; gone;\n"),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.declarations(&indexer, "c.ts", "here;", "here"),
        ["b.ts:3:14"]
    );
    assert_eq!(
        project.usages(&indexer, "b.ts", "const here", "here"),
        ["c.ts:2:1"]
    );
    assert_eq!(
        project.usages(&indexer, "c.ts", "gone;", "gone"),
        ["c.ts:2:7"]
    );
}

#[test]
fn an_import_circle_over_ten_files_ends() {
    let files: Vec<(String, String)> = (0..10)
        .map(|n| {
            let next = (n + 1) % 10;
            let text = format!(
                "import {{ f{next} }} from './m{next}';\nexport function f{n}() {{ f{next}(); }}\n"
            );
            (format!("m{n}.ts"), text)
        })
        .collect();
    let files: Vec<(&str, &str)> = files
        .iter()
        .map(|(a, b)| (a.as_str(), b.as_str()))
        .collect();
    let project = Sandbox::with(&files);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "m3.ts", "function f3", "f3"),
        ["m2.ts:2:24"]
    );
}

/// A new Vite project keeps its compiler options in `tsconfig.app.json` and
/// only refers to it from `tsconfig.json`.
#[test]
fn an_alias_in_a_referenced_config_is_followed() {
    let project = Sandbox::with(&[
        (
            "tsconfig.json",
            r#"{"files":[],"references":[{"path":"./tsconfig.app.json"}]}"#,
        ),
        (
            "tsconfig.app.json",
            r#"{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}"#,
        ),
        ("src/sum.ts", "export const sum = 1;\n"),
        ("src/main.ts", "import { sum } from '@/sum';\nsum;\n"),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "src/sum.ts", "sum", "sum"),
        ["src/main.ts:2:1"]
    );
}

#[test]
fn columns_count_utf16_units_on_a_line_with_other_scripts() {
    let project = Sandbox::with(&[
        ("a.ts", "/* 😀ä */ export const größe = 1;\n"),
        (
            "b.ts",
            "import { größe } from './a';\nconst s = '😀日本'; größe;\n",
        ),
        (
            "c.rs",
            "fn größe() {}\nfn f() { let s = \"😀日本\"; größe(); }\n",
        ),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.declarations(&indexer, "b.ts", "größe;", "größe"),
        ["a.ts:1:24"]
    );
    assert_eq!(
        project.usages(&indexer, "a.ts", "größe", "größe"),
        ["b.ts:2:19"]
    );
    assert_eq!(
        project.usages(&indexer, "c.rs", "größe", "größe"),
        ["c.rs:2:26"]
    );
}

// --- Rust

#[test]
fn a_function_behind_a_module_inside_a_macro_is_a_use() {
    let project = Sandbox::with(&[
        CARGO,
        (
            "src/lib.rs",
            "mod tools;\nfn f() {\n    tools::hammer();\n    assert_eq!(tools::hammer(), 1);\n    list![tools::hammer, crate::tools::hammer];\n}\n",
        ),
        ("src/tools.rs", "pub fn hammer() -> u8 { 1 }\n"),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "src/tools.rs", "hammer", "hammer");
    assert_eq!(
        found,
        [
            "src/lib.rs:3:12",
            "src/lib.rs:4:23",
            "src/lib.rs:5:18",
            "src/lib.rs:5:40"
        ]
    );
}

#[test]
fn a_name_in_a_format_string_is_a_use() {
    let project = Sandbox::with(&[
        CARGO,
        (
            "src/lib.rs",
            "fn f() {\n    let name = 1;\n    println!(\"{name} {}\", name);\n}\n",
        ),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "src/lib.rs", "let name", "name");
    assert_eq!(found, ["src/lib.rs:3:16", "src/lib.rs:3:27"]);
}

#[test]
fn a_field_name_inside_a_macro_is_not_the_local_variable() {
    let project = Sandbox::with(&[
        CARGO,
        (
            "src/lib.rs",
            "struct Point { width: u8 }\nfn f(width: u8) {\n    assert_eq!(make(), Point { width: 3 });\n    drop(width);\n}\n",
        ),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "src/lib.rs", "f(width", "width");
    assert_eq!(found, ["src/lib.rs:4:10"]);
}

#[test]
fn a_crate_with_a_library_and_a_program_has_two_roots() {
    let project = Sandbox::with(&[
        CARGO,
        ("src/lib.rs", "pub mod tools;\n"),
        ("src/tools.rs", "pub fn hammer() {}\n"),
        ("src/main.rs", "mod cli;\nfn main() { cli::start(); }\n"),
        ("src/cli.rs", "pub fn start() {}\n"),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "src/cli.rs", "start", "start");
    assert_eq!(found, ["src/main.rs:2:18"]);
}

#[test]
fn a_path_attribute_with_dots_leads_to_the_indexed_file() {
    let project = Sandbox::with(&[
        CARGO,
        ("src/lib.rs", "mod deep;\n"),
        (
            "src/deep/mod.rs",
            "#[path = \"../../shared/tools.rs\"]\nmod tools;\nfn f() { tools::hammer(); }\n",
        ),
        ("shared/tools.rs", "pub fn hammer() {}\n"),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "shared/tools.rs", "hammer", "hammer");
    assert_eq!(found, ["src/deep/mod.rs:3:17"]);
}

/// Tests in a file of their own start with `use super::*`. The uses in them
/// are left out of the answer without a word.
#[test]
fn a_use_through_a_glob_import_is_at_least_a_candidate() {
    let project = Sandbox::with(&[
        CARGO,
        (
            "src/lib.rs",
            "pub fn hammer() {}\n#[cfg(test)]\n#[path = \"lib_tests.rs\"]\nmod tests;\n",
        ),
        ("src/lib_tests.rs", "use super::*;\nfn t() { hammer(); }\n"),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "src/lib.rs", "hammer", "hammer");
    assert_eq!(found, ["src/lib_tests.rs:2:10 ?"]);
}

#[test]
fn an_enum_variant_and_a_trait_method_go_by_name() {
    let project = Sandbox::with(&[
        CARGO,
        (
            "src/lib.rs",
            "pub enum Tone { Dark }\ntrait Paint { fn paint(&self); }\nimpl Paint for Tone { fn paint(&self) {} }\nfn f(t: Tone) { t.paint(); Tone::Dark.paint(); matches!(t, Tone::Dark); }\n",
        ),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "src/lib.rs", "{ Dark", "Dark"),
        ["src/lib.rs:4:34 ?", "src/lib.rs:4:66 ?"]
    );
    assert_eq!(
        project.usages(&indexer, "src/lib.rs", "fn paint", "paint"),
        ["src/lib.rs:4:19 ?", "src/lib.rs:4:39 ?"]
    );
}

// --- Python

/// The project folder is opened, the Python code lies in `backend/`.
#[test]
fn a_python_package_below_a_folder_of_the_project_is_found() {
    let project = Sandbox::with(&[
        ("backend/pyproject.toml", "[project]\nname = \"api\"\n"),
        ("backend/app/__init__.py", ""),
        ("backend/app/models.py", "class User:\n    pass\n"),
        (
            "backend/app/main.py",
            "from app.models import User\n\nUser()\n",
        ),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "backend/app/models.py", "User", "User");
    assert_eq!(found, ["backend/app/main.py:3:1"]);
}

#[test]
fn python_uses_of_all_kinds_are_found() {
    let project = Sandbox::with(&[
        ("kit/__init__.py", "from .tool import Tool as Tool\n"),
        (
            "kit/tool.py",
            "import functools\n\nclass Tool:\n    LIMIT = 1\n\n@functools.cache\ndef make(kind: 'Tool' = None) -> Tool:\n    return Tool()\n",
        ),
        (
            "main.py",
            "import kit.tool\nfrom kit import Tool\nfrom kit.tool import make as build\n\ndef run(t: Tool):\n    x = f'{Tool.LIMIT}'\n    isinstance(t, (Tool, int))\n    return kit.tool.Tool(), build()\n",
        ),
        ("other.py", "class Tool:\n    pass\n\nTool()\n"),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "kit/tool.py", "class Tool", "Tool"),
        [
            "kit/tool.py:7:34",
            "kit/tool.py:8:12",
            "main.py:5:12",
            "main.py:6:12",
            "main.py:7:20",
            "main.py:8:21"
        ]
    );
    assert_eq!(
        project.usages(&indexer, "kit/tool.py", "def make", "make"),
        ["main.py:8:29"]
    );
}

// --- Go

#[test]
fn go_uses_of_all_kinds_are_found() {
    let project = Sandbox::with(&[
        ("go.mod", "module example.com/kit\n\ngo 1.22\n"),
        (
            "shapes/circle.go",
            "package shapes\n\ntype Circle struct{ Radius int }\n\nfunc New(r int) *Circle { return &Circle{Radius: r} }\n\nfunc (c *Circle) Area() int { return c.Radius }\n",
        ),
        ("shapes/set.go", "package shapes\n\ntype Set[T any] struct{ items []T }\n\nvar all Set[Circle]\n"),
        (
            "main.go",
            "package main\n\nimport (\n\tgeo \"example.com/kit/shapes\"\n)\n\ntype Wheel struct{ geo.Circle }\n\nfunc main() {\n\tvar c geo.Circle\n\tcs := []geo.Circle{*geo.New(1)}\n\tCircle := 1\n\t_, _, _ = c, cs, Circle\n}\n",
        ),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "shapes/circle.go", "type Circle", "Circle"),
        [
            "main.go:7:24",
            "main.go:10:12",
            "main.go:11:14",
            "shapes/circle.go:5:18",
            "shapes/circle.go:5:35",
            "shapes/circle.go:7:10",
            "shapes/set.go:5:13"
        ]
    );
}

// --- Several languages in one project

/// `render` comes from an installed library. A Rust function of that name is
/// not what a TypeScript file means.
#[test]
fn a_name_from_a_library_does_not_lead_to_another_language() {
    let project = Sandbox::with(&[
        (
            "src/a.test.ts",
            "import { render } from 'some-library';\nrender();\nbox.render();\n",
        ),
        CARGO,
        (
            "src/lib.rs",
            "pub fn render() {}\npub struct A;\nimpl A { pub fn render(&self) {} }\n",
        ),
    ]);
    let indexer = project.scanned();
    let found = project.declarations(&indexer, "src/a.test.ts", "render();", "render");
    assert!(!found.iter().any(|at| at.contains(".rs")), "{found:?}");
    let found = project.declarations(&indexer, "src/a.test.ts", "box.render", "render");
    assert!(!found.iter().any(|at| at.contains(".rs")), "{found:?}");
}

/// At most 200 files are read for a member, in the order of their paths.
/// Files of another language take the places of the ones that matter.
#[test]
fn files_of_another_language_do_not_use_up_the_limit_of_a_member() {
    let project = Sandbox::with(&[
        ("web/box.ts", "export interface Box { size: number }\n"),
        (
            "web/use.ts",
            "import { Box } from './box';\nexport const f = (b: Box) => b.size;\n",
        ),
    ]);
    for n in 0..200 {
        project.write(&format!("api/m{n}.py"), "def f(a):\n    return a.size\n");
    }
    let indexer = project.scanned();
    let found = project.usages(&indexer, "web/box.ts", "size", "size");
    assert!(
        found.iter().any(|at| at.starts_with("web/use.ts:2:")),
        "{} places",
        found.len()
    );
}

// --- Harder Python and Go

#[test]
fn python_scopes_are_read_right() {
    let project = Sandbox::with(&[
        ("a/__init__.py", ""),
        ("a/b/__init__.py", "from .c.d import *\n"),
        ("a/b/c/__init__.py", ""),
        ("a/b/c/d.py", "def total(x=1):\n    return x\n\ndef other(total=None):\n    return total\n"),
        (
            "main.py",
            "import a.b.c.d\nimport a.b.c.d as d\nfrom a.b import total\n\n\
             def f():\n    d.total()\n    total(total=1)\n    return [total for total in range(3)]\n\n\
             class K:\n    def m(self):\n        return total(), self.total\n",
        ),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "a/b/c/d.py", "def total", "total");
    assert_eq!(found, ["main.py:6:7", "main.py:7:5", "main.py:12:16"]);
}

#[test]
fn go_scopes_and_package_names_are_read_right() {
    let project = Sandbox::with(&[
        ("go.mod", "module example.com/kit\n\ngo 1.22\n"),
        ("log/log.go", "package log\n\nconst (\n\tDebug = iota\n\tInfo\n)\n\nfunc Print[T any](v T) { _ = Info }\n"),
        (
            "app/app.go",
            "package app\n\nimport \"example.com/kit/log\"\n\nvar level = log.Info\n\nfunc Run() {\n\tdefer func() { log.Print[int](log.Info) }()\n\tif log := level; log == 1 {\n\t\t_ = log\n\t}\n\tprinter := log.Print[string]\n\tprinter(\"x\")\n}\n",
        ),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "log/log.go", "Info", "Info"),
        ["app/app.go:5:17", "app/app.go:8:36", "log/log.go:8:30"]
    );
    assert_eq!(
        project.usages(&indexer, "log/log.go", "Print", "Print"),
        ["app/app.go:8:21", "app/app.go:12:17"]
    );
}

#[test]
fn a_python_name_behind_four_modules_is_a_use() {
    let project = Sandbox::with(&[
        ("a/__init__.py", ""),
        ("a/b/__init__.py", ""),
        ("a/b/c/__init__.py", ""),
        ("a/b/c/d.py", "def total():\n    pass\n"),
        ("main.py", "import a.b.c.d\na.b.c.d.total()\n"),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "a/b/c/d.py", "total", "total");
    assert_eq!(found, ["main.py:2:9"]);
}

/// In a class body the right side is read before the name is made.
#[test]
fn a_python_class_attribute_named_like_its_value_uses_the_outer_name() {
    let project = Sandbox::with(&[(
        "main.py",
        "def total():\n    pass\n\nclass K:\n    total = total()\n",
    )]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "main.py", "def total", "total");
    assert_eq!(found, ["main.py:5:13"]);
}

#[test]
fn a_comment_behind_the_go_module_path_does_not_belong_to_it() {
    let project = Sandbox::with(&[
        ("go.mod", "module example.com/kit // the kit\n"),
        ("log/log.go", "package log\n\nfunc Print() {}\n"),
        (
            "main.go",
            "package main\n\nimport \"example.com/kit/log\"\n\nfunc main() { log.Print() }\n",
        ),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "log/log.go", "Print", "Print");
    assert_eq!(found, ["main.go:5:19"]);
}

/// Two closures in two macro calls have a parameter of one name each.
#[test]
fn a_closure_parameter_inside_a_macro_is_known_in_that_closure_only() {
    let project = Sandbox::with(&[
        CARGO,
        (
            "src/lib.rs",
            "pub fn one(a: Option<u8>) {\n    assert_eq!(a.map(|r| r + 1), None);\n    assert_eq!(a.map(|r| r + 2), None);\n}\npub fn two(a: Option<u8>) {\n    assert_eq!(a.map(|r| r + 3), None);\n}\n",
        ),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "src/lib.rs", "r + 1", "r");
    assert!(
        !found
            .iter()
            .any(|at| at.contains(":3:") || at.contains(":6:")),
        "{found:?}"
    );
}
