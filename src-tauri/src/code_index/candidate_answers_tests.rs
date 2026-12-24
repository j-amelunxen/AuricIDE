//! Where an answer is a candidate, where it is sure, and where a list says
//! that it was cut. One small project for each rule, with what the rule must
//! not take in beside what it finds.

use super::navigator::{Navigator, FILES_READ_BY_SPELLING};
use super::test_project::offset_of;
use super::test_sandbox::Sandbox;

const CARGO: (&str, &str) = ("Cargo.toml", "[package]\nname = \"kit\"\n");

// --- A file that takes in every name of another

#[test]
fn a_name_the_taking_file_declares_or_imports_itself_is_not_the_one_taken_in() {
    let project = Sandbox::with(&[
        CARGO,
        (
            "src/lib.rs",
            "pub fn hammer() {}\npub fn saw() {}\nmod own;\nmod named;\n",
        ),
        (
            "src/own.rs",
            "use super::*;\nfn hammer() {}\nfn t() { hammer(); saw(); }\n",
        ),
        (
            "src/named.rs",
            "use super::*;\nuse super::hammer;\nfn t() { hammer(); }\n",
        ),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "src/lib.rs", "fn hammer", "hammer"),
        ["src/named.rs:3:10"]
    );
    assert_eq!(
        project.usages(&indexer, "src/lib.rs", "fn saw", "saw"),
        ["src/own.rs:3:20 ?"]
    );
}

#[test]
fn a_name_a_file_only_imports_reaches_the_file_that_takes_in_all_its_names() {
    let project = Sandbox::with(&[
        CARGO,
        ("src/lib.rs", "mod tools;\nmod report;\n"),
        ("src/tools.rs", "pub fn hammer() {}\n"),
        (
            "src/report.rs",
            "use crate::tools::hammer;\nfn f() { hammer(); }\n#[cfg(test)]\nmod tests;\n",
        ),
        (
            "src/report/tests.rs",
            "use super::*;\nfn t() { hammer(); other(); }\n",
        ),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "src/tools.rs", "hammer", "hammer"),
        ["src/report.rs:2:10", "src/report/tests.rs:2:10 ?"]
    );
    // Asked from the file that takes the names in, as the editor has it.
    assert_eq!(
        project.usages(&indexer, "src/report.rs", "hammer();", "hammer"),
        ["src/report.rs:2:10", "src/report/tests.rs:2:10 ?"]
    );
}

#[test]
fn a_python_file_that_imports_every_name_may_use_each_of_them() {
    let project = Sandbox::with(&[
        (
            "shapes.py",
            "def area():\n    pass\n\ndef side():\n    pass\n",
        ),
        (
            "main.py",
            "from shapes import *\n\ndef side():\n    pass\n\narea()\nside()\n",
        ),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "shapes.py", "def area", "area"),
        ["main.py:6:1 ?"]
    );
    let none: [&str; 0] = [];
    assert_eq!(
        project.usages(&indexer, "shapes.py", "def side", "side"),
        none
    );
}

#[test]
fn passing_every_name_on_takes_none_in() {
    let project = Sandbox::with(&[
        ("sum.ts", "export function sum() {}\n"),
        ("index.ts", "export * from './sum';\nsum();\n"),
        ("main.ts", "import { sum } from './index';\nsum();\n"),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "sum.ts", "sum", "sum"),
        ["main.ts:2:1"]
    );
}

// --- An import that leads to no file of the project

#[test]
fn an_import_that_leads_nowhere_counts_by_the_name_it_asks_for() {
    let project = Sandbox::with(&[
        (
            "lib/tools.ts",
            "export function hammer() {}\nexport { hammer as mallet };\nexport default hammer;\n",
        ),
        ("a.ts", "import { hammer } from 'kit';\nhammer();\n"),
        ("b.ts", "import { mallet as m } from 'kit';\nm();\n"),
        ("c.ts", "import hammer from 'kit';\nhammer();\n"),
        // Another name, a default import under another name, a whole file.
        ("d.ts", "import { saw as hammer } from 'kit';\nhammer();\n"),
        ("e.ts", "import tool from 'kit';\ntool();\n"),
        ("f.ts", "import * as hammer from 'kit';\nhammer.hammer();\n"),
        // Another language.
        ("g.py", "from kit import hammer\nhammer()\n"),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "lib/tools.ts", "function hammer", "hammer"),
        [
            "a.ts:2:1 ?",
            "b.ts:2:1 ?",
            "c.ts:2:1 ?",
            "lib/tools.ts:2:10",
            "lib/tools.ts:3:16"
        ]
    );
}

#[test]
fn the_open_file_is_read_as_the_editor_has_it_for_imports_that_lead_nowhere() {
    let project = Sandbox::with(&[
        (
            "tools.ts",
            "export function hammer() {}
",
        ),
        (
            "main.ts",
            "import { hammer } from './tools';
hammer();
",
        ),
    ]);
    let indexer = project.scanned();
    // Not saved yet: a second import of the name, from a place nobody knows.
    let text = "import { hammer } from './tools';\nimport { hammer as other } from 'kit';\n\
                hammer();\nother();\n";
    let navigator = Navigator::in_project(indexer.project());
    let offset = offset_of(text, "hammer();", "hammer");
    let found = navigator.usages(&project.path("main.ts"), text, offset);
    assert_eq!(
        project.spell(&found.unwrap().locations),
        ["main.ts:3:1", "main.ts:4:1 ?"]
    );
}

#[test]
fn an_import_that_is_followed_stays_sure_beside_one_that_leads_nowhere() {
    let project = Sandbox::with(&[
        ("tools.ts", "export function hammer() {}\n"),
        ("a.ts", "import { hammer } from './tools';\nhammer();\n"),
        ("b.ts", "import { hammer } from './gone';\nhammer();\n"),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.usages(&indexer, "tools.ts", "hammer", "hammer"),
        ["a.ts:2:1", "b.ts:2:1 ?"]
    );
}

// --- A list that was cut

fn member_in(files: usize) -> Sandbox {
    let project = Sandbox::with(&[("box.ts", "export interface Box { size: number }\n")]);
    for n in 0..files {
        project.write(
            &format!("use{n:03}.ts"),
            "export const f = (b) => b.size;\n",
        );
    }
    project
}

#[test]
fn a_list_of_usages_says_when_files_were_left_out() {
    for (files, cut) in [
        (FILES_READ_BY_SPELLING, false),
        (FILES_READ_BY_SPELLING + 1, true),
    ] {
        let project = member_in(files);
        let indexer = project.scanned();
        let navigator = Navigator::in_project(indexer.project());
        let path = project.path("box.ts");
        let text = std::fs::read_to_string(&path).unwrap();
        let offset = offset_of(&text, "size: number", "size");
        let found = navigator.usages(&path, &text, offset).unwrap();
        assert_eq!(found.locations.len(), FILES_READ_BY_SPELLING, "{files}");
        assert_eq!(found.truncated, cut, "{files} files");
        let view = navigator.atlas(&path, &text, offset).unwrap().unwrap();
        assert_eq!(view.truncated, cut, "{files} files");
        let answer = serde_json::to_value(&found).unwrap();
        assert_eq!(answer.get("truncated").is_some(), cut, "{files} files");
    }
}

#[test]
fn imports_that_lead_nowhere_are_read_up_to_the_limit_and_say_so() {
    let project = Sandbox::with(&[("tools.ts", "export function hammer() {}\n")]);
    for n in 0..=FILES_READ_BY_SPELLING {
        let text = "import { hammer } from 'kit';\nhammer();\n";
        project.write(&format!("use{n:03}.ts"), text);
    }
    let indexer = project.scanned();
    let navigator = Navigator::in_project(indexer.project());
    let path = project.path("tools.ts");
    let text = std::fs::read_to_string(&path).unwrap();
    let found = navigator.usages(&path, &text, offset_of(&text, "hammer", "hammer"));
    let found = found.unwrap();
    assert_eq!(found.locations.len(), FILES_READ_BY_SPELLING);
    assert!(found.truncated);
}
