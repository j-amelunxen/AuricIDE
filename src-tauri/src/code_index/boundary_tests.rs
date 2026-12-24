//! Lines no other test noticed when they were taken out.

use super::languages::LanguageSpec;
use super::navigator::Navigator;
use super::test_sandbox::Sandbox;

fn resolved(project: &Sandbox, from: &str, source: &str) -> usize {
    let spec = LanguageSpec::for_path(from).unwrap();
    spec.resolver(&project.root)
        .resolve(&project.root.join(from), source)
        .len()
}

#[test]
fn a_crate_or_go_module_above_the_project_is_not_used() {
    let project = Sandbox::with(&[
        ("src/a.rs", ""),
        ("src/tools.rs", ""),
        ("shapes/a.go", "package shapes\n"),
        ("main.go", "package main\n"),
    ]);
    project.write_outside("Cargo.toml", "[package]\nname = \"above\"\n");
    project.write_outside("src/lib.rs", "mod tools;\n");
    project.write_outside("src/tools.rs", "");
    project.write_outside("go.mod", "module example.com/above\n");
    assert_eq!(resolved(&project, "src/a.rs", "crate::tools"), 0);
    assert_eq!(
        resolved(&project, "main.go", "example.com/above/project/shapes"),
        0
    );
}

#[test]
fn at_most_two_hundred_other_files_are_read_for_a_member() {
    let project = Sandbox::with(&[("a.ts", "export interface Box { size: number }\n")]);
    for n in 0..205 {
        project.write(&format!("f{n}.ts"), "box.size;\n");
    }
    let indexer = project.scanned();
    assert_eq!(project.usages(&indexer, "a.ts", "size", "size").len(), 200);
}

/// The declaration in the open file is a candidate like the others when the
/// name was found by its spelling.
#[test]
fn a_member_of_the_open_file_is_marked_as_a_candidate() {
    let project = Sandbox::with(&[
        ("a.ts", "export class A { send() {} }\n"),
        ("b.ts", "export class B { send() {} }\nclient.send();\n"),
    ]);
    let indexer = project.scanned();
    let text = std::fs::read_to_string(project.path("b.ts")).unwrap();
    let found = Navigator::in_project(indexer.project())
        .declarations(&project.path("b.ts"), &text, text.rfind("send").unwrap())
        .unwrap();
    assert_eq!(found.len(), 2);
    assert!(found.iter().all(|found| found.candidate));
}

/// `export *` passes every name on but the default export, for usages too.
#[test]
fn a_default_export_is_not_passed_on_by_export_star() {
    let project = Sandbox::with(&[
        ("a.ts", "export default function make() {}\n"),
        (
            "index.ts",
            "export * from './a';\nexport default function other() {}\n",
        ),
        ("main.ts", "import other from './index';\nother();\n"),
    ]);
    let indexer = project.scanned();
    assert!(project.usages(&indexer, "a.ts", "make", "make").is_empty());
    assert_eq!(
        project.usages(&indexer, "index.ts", "other", "other"),
        ["main.ts:2:1"]
    );
}

/// Python lets a file import a name twice. Both imports lead to the same
/// uses.
#[test]
fn a_use_behind_two_imports_of_one_name_is_listed_once() {
    let project = Sandbox::with(&[
        ("kit.py", "def tool():\n    pass\n"),
        (
            "app.py",
            "from kit import tool\nfrom kit import tool\n\ntool()\n",
        ),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "kit.py", "def tool", "tool");
    assert_eq!(found, ["app.py:4:1"]);
}
