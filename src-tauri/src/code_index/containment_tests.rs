//! A project that is merely opened must not make the index read, keep or
//! show a line of a file outside its root.

use super::answers::CodeLocation;
use super::indexer::Indexer;
use super::languages::LanguageSpec;
use super::navigator::Navigator;
use super::symbol_index::{DeclarationRow, FileRecord, Stamp, SymbolIndex};
use super::test_sandbox::Sandbox;
use std::os::unix::fs::symlink;

const SECRET: &str = "SECRET-LINE";

fn shows_the_secret(found: &[CodeLocation]) -> bool {
    found.iter().any(|found| found.line_text.contains(SECRET))
}

#[test]
fn a_rust_path_attribute_does_not_lead_out_of_the_project() {
    let project = Sandbox::with(&[
        ("Cargo.toml", "[package]\nname = \"kit\"\n"),
        (
            "src/lib.rs",
            "#[path = \"../../outside/secret.txt\"]\nmod secret;\nfn f() { secret::key(); }\n",
        ),
    ]);
    project.write_outside("outside/secret.txt", &format!("{SECRET}\n"));
    let indexer = project.scanned();
    let found = project.declarations_at(&indexer, "src/lib.rs", "secret::key", "secret");
    assert!(!shows_the_secret(&found), "{found:?}");
}

#[test]
fn an_absolute_rust_path_attribute_does_not_lead_out_of_the_project() {
    let project = Sandbox::with(&[("Cargo.toml", "[package]\nname = \"kit\"\n")]);
    project.write_outside("credentials", &format!("{SECRET}\n"));
    let outside = project.around().join("credentials");
    let text = format!("#[path = \"{}\"]\nmod secret;\n", outside.display());
    project.write("src/lib.rs", &text);
    let indexer = project.scanned();
    let found = project.declarations_at(&indexer, "src/lib.rs", "mod secret", "secret");
    assert!(!shows_the_secret(&found), "{found:?}");
}

#[test]
fn a_go_import_with_dots_does_not_lead_out_of_the_project() {
    let project = Sandbox::with(&[
        ("go.mod", "module example.com/kit\n"),
        (
            "main.go",
            "package main\n\nimport \"example.com/kit/../outside\"\n\nfunc main() { outside.Key() }\n",
        ),
    ]);
    project.write_outside("outside/key.go", &format!("// {SECRET}\npackage outside\n"));
    let indexer = project.scanned();
    let found = project.declarations_at(&indexer, "main.go", "outside.Key", "outside");
    assert!(!shows_the_secret(&found), "{found:?}");
}

#[test]
fn an_import_of_a_symlink_does_not_show_what_lies_outside() {
    let project = Sandbox::with(&[
        ("src/main.ts", "import * as s from './link';\ns.key;\n"),
        ("app.py", "import linked\nlinked.key\n"),
    ]);
    project.write_outside("secret", &format!("{SECRET}\n"));
    let secret = project.around().join("secret");
    symlink(&secret, project.root.join("src/link.ts")).unwrap();
    symlink(&secret, project.root.join("linked.py")).unwrap();
    let indexer = project.scanned();
    let script = project.declarations_at(&indexer, "src/main.ts", "s.key", "s");
    let python = project.declarations_at(&indexer, "app.py", "linked.key", "linked");
    assert!(!shows_the_secret(&script), "{script:?}");
    assert!(!shows_the_secret(&python), "{python:?}");
}

#[test]
fn a_scan_does_not_follow_symlinks() {
    let project = Sandbox::with(&[("src/main.ts", "export const a = 1;\n")]);
    project.write_outside("outside/secret.ts", "export const SECRET = 1;\n");
    let outside = project.around().join("outside");
    symlink(&outside, project.root.join("linked")).unwrap();
    symlink(outside.join("secret.ts"), project.root.join("one.ts")).unwrap();
    symlink(&project.root, project.root.join("loop")).unwrap();
    let indexer = project.scanned();
    assert_eq!(indexer.project().index().file_count().unwrap(), 1);
}

#[test]
fn a_symlink_the_watcher_reports_is_not_followed_either() {
    let project = Sandbox::with(&[("src/main.ts", "export const a = 1;\n")]);
    project.write_outside("outside/secret.ts", "export const SECRET = 1;\n");
    project.write_outside("outside/diary.md", "`SECRET` note\n");
    let indexer = project.scanned();
    let outside = project.around().join("outside");
    symlink(&outside, project.root.join("linked")).unwrap();
    symlink(outside.join("secret.ts"), project.root.join("one.ts")).unwrap();
    indexer.apply_changes(&[project.path("linked"), project.path("one.ts")]);
    let paths: Vec<String> = indexer
        .project()
        .index()
        .stamps()
        .unwrap()
        .into_keys()
        .collect();
    assert_eq!(paths, [project.path("src/main.ts")]);
}

#[test]
fn a_symlink_loop_the_watcher_reports_ends() {
    let project = Sandbox::with(&[("src/main.ts", "export const a = 1;\n")]);
    let indexer = project.scanned();
    symlink(&project.root, project.root.join("loop")).unwrap();
    indexer.apply_changes(&[project.path("loop")]);
    assert_eq!(indexer.project().index().file_count().unwrap(), 1);
}

#[test]
fn relative_imports_aliases_and_links_stay_inside() {
    let project = Sandbox::with(&[
        (
            "tsconfig.json",
            r#"{"compilerOptions":{"baseUrl":"..","paths":{"@out/*":["../outside/*"],"@abs":["/etc/hosts"]}}}"#,
        ),
        ("src/a.ts", ""),
        ("app/a.py", ""),
        ("docs/a.md", ""),
    ]);
    project.write_outside("outside/secret.ts", "export const SECRET = 1;\n");
    project.write_outside("outside/secret.py", "SECRET = 1\n");
    project.write_outside("outside/secret.md", "`SECRET`\n");
    let cases = [
        ("src/a.ts", "../../outside/secret"),
        ("src/a.ts", "@out/secret"),
        ("src/a.ts", "@abs"),
        ("src/a.ts", "outside/secret"),
        ("app/a.py", "...outside.secret"),
        ("docs/a.md", "../../outside/secret.md"),
        ("docs/a.md", "/../outside/secret.md"),
    ];
    for (from, source) in cases {
        let spec = LanguageSpec::for_path(from).unwrap();
        let found = spec
            .resolver(&project.root)
            .resolve(&project.root.join(from), source);
        assert!(found.is_empty(), "{source} led to {found:?}");
    }
}

/// `.auric/code-index.db` can come with a repository or an archive. Its rows
/// are believed until the first scan has removed them.
#[test]
fn an_index_that_came_with_the_project_does_not_point_outside() {
    let project = Sandbox::with(&[("src/main.ts", "wanted;\n")]);
    project.write_outside("secret", &format!("first\n{SECRET}\n"));
    let secret = project
        .around()
        .join("secret")
        .to_string_lossy()
        .into_owned();
    {
        let shipped = SymbolIndex::open(&project.root).unwrap();
        let stamp = Stamp {
            modified_ms: 0,
            size: 0,
        };
        let record = FileRecord {
            language: "typescript",
            declarations: vec![DeclarationRow {
                name: "wanted".into(),
                kind: "variable".into(),
                line: 2,
                column: 1,
                exported: true,
                member: false,
            }],
            ..Default::default()
        };
        shipped.update(&secret, stamp, &record).unwrap();
    }
    let indexer = Indexer::open(&project.root, |_| {}).unwrap();
    let found = Navigator::in_project(indexer.project())
        .declarations(&project.path("src/main.ts"), "wanted;\n", 0)
        .unwrap();
    assert!(!shows_the_secret(&found), "{found:?}");
}

/// The index opens whatever `.auric/code-index.db` is a link to.
#[test]
fn a_linked_index_file_leaves_the_foreign_database_alone() {
    let project = Sandbox::with(&[(".auric/.gitignore", "*\n")]);
    let foreign = project.around().join("foreign.db");
    rusqlite::Connection::open(&foreign)
        .unwrap()
        .execute_batch("CREATE TABLE notes (text TEXT); INSERT INTO notes VALUES ('mine');")
        .unwrap();
    let before = std::fs::read(&foreign).unwrap();
    symlink(&foreign, project.root.join(".auric/code-index.db")).unwrap();
    let _ = Indexer::open(&project.root, |_| {});
    assert!(foreign.exists());
    assert!(
        std::fs::read(&foreign).unwrap() == before,
        "the foreign file was written to"
    );
}

/// The editor shows files from anywhere on the disk. A file that is not the
/// project's is answered from its own text, and nothing beside it is read.
#[test]
fn a_file_from_outside_the_project_is_answered_from_its_own_text() {
    let project = Sandbox::with(&[
        ("src/tool.ts", "export class Tool { send() {} }\n"),
        ("go.mod", "module example.com/kit\n"),
    ]);
    project.write_outside(
        "outside/secret.ts",
        &format!("export const key = 1; // {SECRET}\n"),
    );
    project.write_outside(
        "outside/key.go",
        &format!("package outside\n\nfunc Key() {{}} // {SECRET}\n"),
    );
    let outside = |name: &str| project.around().join("outside").join(name);
    let script = "import { key } from './secret';\nkey;\nclient.send();\n";
    let go = "package outside\n\nfunc use() { Key() }\n";
    let indexer = project.scanned();
    let navigator = Navigator::in_project(indexer.project());
    // `send` and `Key` are declared in no text that may be read.
    for (name, text, word, found_in_the_file) in [
        ("main.ts", script, "key;", true),
        ("main.ts", script, "send", false),
        ("use.go", go, "Key", false),
    ] {
        std::fs::write(outside(name), text).unwrap();
        let open = outside(name).to_string_lossy().into_owned();
        let offset = text.find(word).unwrap();
        let mut found = navigator.declarations(&open, text, offset).unwrap();
        found.extend(navigator.usages(&open, text, offset).unwrap().locations);
        let atlas = navigator.atlas(&open, text, offset).unwrap();
        let files = atlas.iter().flat_map(|atlas| {
            let files = atlas.used_by.iter().chain(&atlas.mentions);
            files.flat_map(|file| file.locations.clone())
        });
        found.extend(files);
        found.extend(atlas.iter().filter_map(|atlas| atlas.declaration.clone()));
        let declared = navigator.declarations(&open, text, offset).unwrap();
        assert_eq!(!declared.is_empty(), found_in_the_file, "{word}");
        let elsewhere: Vec<_> = found.iter().filter(|found| found.path != open).collect();
        assert!(elsewhere.is_empty(), "{word} led to {elsewhere:?}");
    }
}

/// A row of a shipped index can name a path that is spelled inside the
/// project and is a link to somewhere else.
#[test]
fn a_row_for_a_link_in_an_index_that_came_with_the_project_shows_nothing() {
    let project = Sandbox::with(&[("src/main.ts", "wanted;\n")]);
    project.write_outside("secret", &format!("first\n{SECRET}\n"));
    symlink(
        project.around().join("secret"),
        project.root.join("src/link.ts"),
    )
    .unwrap();
    {
        let shipped = SymbolIndex::open(&project.root).unwrap();
        let stamp = Stamp {
            modified_ms: 0,
            size: 0,
        };
        let record = FileRecord {
            language: "typescript",
            declarations: vec![DeclarationRow {
                name: "wanted".into(),
                kind: "variable".into(),
                line: 2,
                column: 1,
                exported: true,
                member: false,
            }],
            used_names: vec!["wanted".into()],
            ..Default::default()
        };
        shipped
            .update(&project.path("src/link.ts"), stamp, &record)
            .unwrap();
    }
    let indexer = Indexer::open(&project.root, |_| {}).unwrap();
    let navigator = Navigator::in_project(indexer.project());
    let open = project.path("src/main.ts");
    let mut found = navigator.declarations(&open, "wanted;\n", 0).unwrap();
    found.extend(navigator.usages(&open, "wanted;\n", 0).unwrap().locations);
    assert!(!shows_the_secret(&found), "{found:?}");
    assert!(found.iter().all(|found| found.path == open), "{found:?}");
}

/// The watcher reports paths below a linked folder like any other.
#[test]
fn a_file_below_a_linked_folder_is_not_taken_in() {
    let project = Sandbox::with(&[("src/main.ts", "export const a = 1;\n")]);
    project.write_outside("outside/deep/secret.ts", "export const SECRET = 1;\n");
    let indexer = project.scanned();
    symlink(
        project.around().join("outside"),
        project.root.join("linked"),
    )
    .unwrap();
    indexer.apply_changes(&[
        project.path("linked/deep/secret.ts"),
        project.path("linked/deep"),
        project.path("src/../linked/deep/secret.ts"),
        project
            .around()
            .join("outside/deep/secret.ts")
            .to_string_lossy()
            .into_owned(),
    ]);
    let index = indexer.project().index();
    assert_eq!(index.file_count().unwrap(), 1);
    assert!(index.declarations_named("SECRET").unwrap().is_empty());
}

/// Not only the index file can be a link: the folder it lies in and the two
/// files SQLite keeps beside it can be, too.
#[test]
fn a_linked_index_folder_or_side_file_is_left_alone() {
    let project = Sandbox::with(&[("src/main.ts", "export const a = 1;\n")]);
    let foreign = project.around().join("foreign");
    std::fs::create_dir_all(&foreign).unwrap();
    symlink(&foreign, project.root.join(".auric")).unwrap();
    assert!(Indexer::open(&project.root, |_| {}).is_err());
    assert_eq!(std::fs::read_dir(&foreign).unwrap().count(), 0);

    let project = Sandbox::with(&[(".auric/.gitignore", "*\n")]);
    let notes = project.around().join("notes");
    std::fs::write(&notes, "mine").unwrap();
    symlink(&notes, project.root.join(".auric/code-index.db-wal")).unwrap();
    assert!(Indexer::open(&project.root, |_| {}).is_err());
    assert_eq!(std::fs::read_to_string(&notes).unwrap(), "mine");
}

/// Opening the index writes nothing but the index into a folder that is
/// there already.
#[test]
fn a_linked_file_beside_the_index_is_not_written_through() {
    let project = Sandbox::with(&[("src/main.ts", "export const a = 1;\n")]);
    std::fs::create_dir_all(project.root.join(".auric")).unwrap();
    let outside = project.around().join("made-by-the-index");
    symlink(&outside, project.root.join(".auric/.gitignore")).unwrap();
    project.scanned();
    assert!(!outside.exists());
}

/// A resolver follows what the source text says. What it answers is checked
/// where the project hands it on, so nothing outside gets into a link of the
/// index either.
#[test]
fn no_import_leads_to_a_file_outside_the_project() {
    let project = Sandbox::with(&[
        ("go.mod", "module example.com/kit\n"),
        ("main.go", "package main\n"),
        ("src/main.ts", ""),
        ("app.py", ""),
        ("pkg/inside.go", "package pkg\n"),
    ]);
    project.write_outside("outside/key.go", "package outside\n");
    project.write_outside("secret", "\n");
    let secret = project.around().join("secret");
    symlink(&secret, project.root.join("src/link.ts")).unwrap();
    symlink(&secret, project.root.join("linked.py")).unwrap();
    symlink(
        project.around().join("outside"),
        project.root.join("vendored"),
    )
    .unwrap();
    let indexer = project.indexer();
    let resolved = |from: &str, source: &str| {
        let spec = LanguageSpec::for_path(from).unwrap();
        indexer.project().resolve(spec, &project.path(from), source)
    };
    assert_eq!(resolved("main.go", "example.com/kit/../outside"), [""; 0]);
    assert_eq!(resolved("main.go", "example.com/kit/vendored"), [""; 0]);
    assert_eq!(resolved("src/main.ts", "./link"), [""; 0]);
    assert_eq!(resolved("app.py", "linked"), [""; 0]);
    assert_eq!(
        resolved("main.go", "example.com/kit/pkg"),
        [project.path("pkg/inside.go")]
    );
}
