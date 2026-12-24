use super::{Indexer, ScanSummary};
use crate::code_index::file_symbols::FileSymbols;
use crate::code_index::index_status::{IndexState, IndexStatus, PROGRESS_INTERVAL};
use crate::code_index::languages::LanguageSpec;
use crate::code_index::symbol_index::{SymbolIndex, INDEX_FILE};
use crate::code_index::test_project::TestProject;
use crate::commands::fs_commands::list_all_files_impl;
use crate::commands::fs_utils::should_filter_watcher_path;
use std::sync::{Arc, Mutex};

/// How many source files the fixture project has.
const FILES: usize = 16;

fn ready(project: &TestProject, files: usize) -> IndexStatus {
    IndexStatus {
        project_root: project.root_text(),
        state: IndexState::Ready,
        indexed: files,
        total: files,
    }
}

fn declared_in(indexer: &Indexer, name: &str) -> Vec<String> {
    let project = indexer.project();
    let found = project.index().declarations_named(name).unwrap();
    found
        .into_iter()
        .map(|found| {
            let inside = std::path::Path::new(&found.path)
                .strip_prefix(project.root())
                .unwrap();
            inside.to_string_lossy().into_owned()
        })
        .collect()
}

/// Where the import of `local` in a file leads, as the index has it.
fn target_of(indexer: &Indexer, project: &TestProject, file: &str, local: &str) -> Option<String> {
    let links = indexer
        .project()
        .index()
        .links_of(&project.path(file))
        .unwrap();
    let link = links
        .into_iter()
        .find(|stored| stored.link.local_name.as_deref() == Some(local))
        .expect("the file imports the name");
    link.link.target_file
}

#[test]
fn a_scan_indexes_every_source_file() {
    let project = TestProject::copy();
    let indexer = project.indexer();
    assert_eq!(indexer.status(), IndexStatus::idle(&project.root_text()));

    let summary = indexer.scan();
    assert_eq!(
        summary,
        ScanSummary {
            files: FILES,
            parsed: FILES,
            removed: 0
        }
    );
    assert_eq!(indexer.status(), ready(&project, FILES));
    assert_eq!(
        declared_in(&indexer, "sum"),
        [
            "src/math/sum.ts",
            "src/other/local-sum.ts",
            "src/other/total.ts"
        ]
    );
    assert_eq!(declared_in(&indexer, "send"), ["src/client.ts"]);
    assert_eq!(
        declared_in(&indexer, "helper"),
        ["src/legacy/lib/helper.js"]
    );
}

#[test]
fn a_scan_stores_where_imports_lead() {
    let project = TestProject::copy();
    let indexer = project.scanned();
    let target = |file, local| target_of(&indexer, &project, file, local);
    assert_eq!(
        target("src/main.ts", "average"),
        Some(project.path("src/math/index.ts"))
    );
    assert_eq!(
        target("src/main.ts", "shapes"),
        Some(project.path("src/shapes/index.ts"))
    );
    assert_eq!(
        target("src/views/Panel.tsx", "plus"),
        Some(project.path("src/math/sum.ts"))
    );
    assert_eq!(
        target("src/legacy/tool.js", "sum"),
        Some(project.path("src/math/sum.ts"))
    );
    assert_eq!(target("src/main.ts", "missing"), None);
    assert_eq!(target("src/main.ts", "useThing"), None);

    let importers = indexer
        .project()
        .index()
        .importers_of(&project.path("src/math/sum.ts"))
        .unwrap();
    let mut files: Vec<String> = importers.into_iter().map(|stored| stored.file).collect();
    files.dedup();
    let expected = [
        "src/legacy/tool.js",
        "src/main.ts",
        "src/math/average.ts",
        "src/math/index.ts",
        "src/views/Panel.tsx",
    ];
    assert_eq!(files, expected.map(|file| project.path(file)));
}

#[test]
fn a_scan_leaves_out_what_the_file_list_and_the_watcher_leave_out() {
    let project = TestProject::copy();
    for skipped in [
        "node_modules/some-library/index.ts",
        ".git/hooks/check.js",
        "dist/bundle.js",
        ".next/server/page.js",
        "copy.auric-wt/src/main.ts",
        "src/.venv/tool.js",
    ] {
        project.write(skipped, "export const generated = 1;\n");
    }
    project.write("notes.txt", "# generated\n");
    project.write(
        "src/huge.js",
        &"export const generated = 1;\n".repeat(40_000),
    );

    let indexer = project.indexer();
    assert_eq!(indexer.scan().files, FILES);
    assert!(declared_in(&indexer, "generated").is_empty());
}

#[test]
fn a_second_scan_reads_only_what_changed() {
    let project = TestProject::copy();
    project.scanned();

    let indexer = project.indexer();
    let unchanged = ScanSummary {
        files: FILES,
        parsed: 0,
        removed: 0,
    };
    assert_eq!(indexer.scan(), unchanged);
    assert_eq!(declared_in(&indexer, "average"), ["src/math/average.ts"]);

    project.write("src/math/average.ts", "export function median() {}\n");
    project.remove("src/other/hooks.ts");
    let summary = indexer.scan();
    assert_eq!(
        summary,
        ScanSummary {
            files: FILES - 1,
            parsed: 1,
            removed: 1
        }
    );
    assert!(declared_in(&indexer, "average").is_empty());
    assert!(declared_in(&indexer, "useThing").is_empty());
    assert_eq!(declared_in(&indexer, "median"), ["src/math/average.ts"]);
}

#[test]
fn a_scan_reports_its_progress() {
    let project = TestProject::copy();
    let seen: Arc<Mutex<Vec<IndexStatus>>> = Arc::default();
    let record = seen.clone();
    let indexer = Indexer::open(&project.root, move |status| {
        record.lock().unwrap().push(status.clone());
    })
    .unwrap();
    indexer.scan();

    let seen = seen.lock().unwrap();
    let first = seen.first().expect("a status");
    assert_eq!(first.state, IndexState::Scanning);
    assert_eq!((first.indexed, first.total), (0, 0));
    assert!(seen.iter().any(|status| {
        status.state == IndexState::Scanning && status.total == FILES && status.indexed < FILES
    }));
    assert_eq!(seen.last(), Some(&ready(&project, FILES)));
    assert!(seen
        .iter()
        .all(|status| status.project_root == project.root_text()));
    // Progress only goes forward, and nothing is reported twice.
    assert!(seen.windows(2).all(|pair| pair[0] != pair[1]));
    assert!(seen
        .windows(2)
        .skip(1)
        .all(|pair| pair[0].indexed <= pair[1].indexed));
}

#[test]
fn a_changed_file_is_read_again() {
    let project = TestProject::copy();
    let indexer = project.scanned();
    let text = project.read("src/math/average.ts");
    project.write(
        "src/math/average.ts",
        &format!("{text}\nexport function median(values: number[]) {{\n  return values[0];\n}}\n"),
    );
    indexer.apply_changes(&[project.path("src/math/average.ts")]);

    assert_eq!(declared_in(&indexer, "median"), ["src/math/average.ts"]);
    assert_eq!(declared_in(&indexer, "average"), ["src/math/average.ts"]);
    assert_eq!(indexer.status().indexed, FILES);
}

#[test]
fn a_deleted_file_is_forgotten() {
    let project = TestProject::copy();
    let indexer = project.scanned();
    project.remove("src/math/sum.ts");
    indexer.apply_changes(&[project.path("src/math/sum.ts")]);

    assert_eq!(
        declared_in(&indexer, "sum"),
        ["src/other/local-sum.ts", "src/other/total.ts"]
    );
    assert_eq!(
        target_of(&indexer, &project, "src/math/average.ts", "sum"),
        None
    );
    assert_eq!(indexer.status(), ready(&project, FILES - 1));
}

#[test]
fn a_new_file_is_indexed_and_imports_that_waited_for_it_lead_there() {
    let project = TestProject::copy();
    let indexer = project.scanned();
    assert_eq!(
        target_of(&indexer, &project, "src/main.ts", "missing"),
        None
    );

    project.write("src/nowhere.ts", "export const missing = 1;\n");
    indexer.apply_changes(&[project.path("src/nowhere.ts")]);

    assert_eq!(declared_in(&indexer, "missing"), ["src/nowhere.ts"]);
    assert_eq!(
        target_of(&indexer, &project, "src/main.ts", "missing"),
        Some(project.path("src/nowhere.ts"))
    );
    assert_eq!(indexer.status().total, FILES + 1);
}

#[test]
fn a_folder_that_came_or_went_is_taken_in_as_a_whole() {
    let project = TestProject::copy();
    let indexer = project.scanned();
    project.write("src/extra/one.ts", "export const one = 1;\n");
    project.write("src/extra/deep/two.ts", "export const two = 2;\n");
    indexer.apply_changes(&[project.path("src/extra")]);
    assert_eq!(declared_in(&indexer, "one"), ["src/extra/one.ts"]);
    assert_eq!(declared_in(&indexer, "two"), ["src/extra/deep/two.ts"]);

    std::fs::remove_dir_all(project.path("src/extra")).unwrap();
    indexer.apply_changes(&[project.path("src/extra")]);
    assert!(declared_in(&indexer, "one").is_empty());
    assert!(declared_in(&indexer, "two").is_empty());
    assert_eq!(indexer.status().total, FILES);
}

#[test]
fn changes_in_skipped_folders_and_other_file_types_are_ignored() {
    let project = TestProject::copy();
    let indexer = project.scanned();
    project.write(
        "node_modules/some-library/index.ts",
        "export const generated = 1;\n",
    );
    project.write("dist/bundle.js", "export const generated = 1;\n");
    project.write("notes.txt", "generated\n");
    indexer.apply_changes(&[
        project.path("node_modules/some-library/index.ts"),
        project.path("node_modules"),
        project.path("dist/bundle.js"),
        project.path("notes.txt"),
        "/somewhere/else/file.ts".to_string(),
    ]);
    assert!(declared_in(&indexer, "generated").is_empty());
    assert_eq!(indexer.status().total, FILES);
}

#[test]
fn a_changed_config_moves_the_imports_it_decides() {
    let project = TestProject::copy();
    let indexer = project.scanned();
    project.write("lib/math/index.ts", "export const average = 1;\n");
    indexer.apply_changes(&[project.path("lib/math/index.ts")]);
    assert_eq!(
        target_of(&indexer, &project, "src/main.ts", "average"),
        Some(project.path("src/math/index.ts"))
    );

    project.write(
        "tsconfig.base.json",
        r#"{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./lib/*"] } } }"#,
    );
    indexer.apply_changes(&[project.path("tsconfig.base.json")]);
    assert_eq!(
        target_of(&indexer, &project, "src/main.ts", "average"),
        Some(project.path("lib/math/index.ts"))
    );
}

#[test]
fn an_index_of_another_version_or_a_damaged_one_is_built_again() {
    let project = TestProject::copy();
    project.scanned();
    let file = project.root.join(".auric").join(INDEX_FILE);

    // What an older build of the app left behind.
    let old = rusqlite::Connection::open(&file).unwrap();
    old.execute_batch("PRAGMA user_version = 0").unwrap();
    drop(old);
    let indexer = project.indexer();
    assert!(declared_in(&indexer, "sum").is_empty());
    assert_eq!(indexer.scan().parsed, FILES);
    assert_eq!(declared_in(&indexer, "send"), ["src/client.ts"]);
    drop(indexer);

    for suffix in ["", "-wal", "-shm"] {
        let side_file = format!("{}{suffix}", file.display());
        if std::path::Path::new(&side_file).exists() {
            std::fs::write(&side_file, b"not a database").unwrap();
        }
    }
    let indexer = project.indexer();
    assert_eq!(indexer.scan().parsed, FILES);
    assert_eq!(declared_in(&indexer, "send"), ["src/client.ts"]);
}

#[test]
fn the_index_file_is_not_a_project_file_and_does_not_wake_the_watcher() {
    let project = TestProject::copy();
    project.scanned();
    let auric = project.root.join(".auric");
    assert!(auric.join(INDEX_FILE).is_file());

    let listed = list_all_files_impl(&project.root).unwrap();
    assert!(listed.iter().all(|path| !path.contains("code-index")));
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let path = format!("{}{suffix}", auric.join(INDEX_FILE).display());
        assert!(should_filter_watcher_path(&path), "{path}");
    }
}

#[test]
fn questions_are_answered_while_the_writer_is_in_a_transaction() {
    let project = TestProject::copy();
    let indexer = project.scanned();
    let writer = SymbolIndex::open(&project.root).unwrap();
    let held: Result<(), String> = writer.batch(|writer| {
        writer.remove(&project.path("src/client.ts"))?;
        // The reader still sees the last committed state and does not wait.
        assert_eq!(declared_in(&indexer, "send"), ["src/client.ts"]);
        Ok(())
    });
    held.unwrap();
    assert!(declared_in(&indexer, "send").is_empty());
}

#[test]
fn a_scan_reports_its_progress_a_few_times_a_second_at_most() {
    // Every status is a write to the frontend's store, so a scan of many
    // files must not report each batch it stores.
    let project = TestProject::copy();
    let extra = 400;
    for number in 0..extra {
        let text = format!("export const value{number} = {number};\n");
        project.write(&format!("src/many/value{number}.ts"), &text);
    }
    let seen: Arc<Mutex<Vec<IndexStatus>>> = Arc::default();
    let record = seen.clone();
    let indexer = Indexer::open(&project.root, move |status| {
        record.lock().unwrap().push(status.clone());
    })
    .unwrap();
    let start = std::time::Instant::now();
    indexer.scan();
    let took = start.elapsed();

    let seen = seen.lock().unwrap();
    let steps = seen
        .iter()
        .filter(|status| status.state == IndexState::Scanning && status.indexed > 0)
        .count();
    let allowed = (took.as_millis() / PROGRESS_INTERVAL.as_millis()) as usize + 1;
    assert!(steps <= allowed, "{steps} steps in {took:?}");
    // The start, the total and the end are reported whatever the pace.
    assert_eq!(seen[0].state, IndexState::Scanning);
    assert!(seen
        .iter()
        .any(|status| status.total == FILES + extra && status.indexed == 0));
    assert_eq!(seen.last(), Some(&ready(&project, FILES + extra)));
    assert_eq!(indexer.status(), ready(&project, FILES + extra));
}

// --- Documents

/// The rows of a document's links as (destination as written, target in the
/// project).
fn links_of(indexer: &Indexer, project: &TestProject, file: &str) -> Vec<(String, Option<String>)> {
    let index = indexer.project().index();
    let links = index.links_of(&project.path(file)).unwrap();
    let root = project.root_text();
    let inside = |target: String| target[root.len() + 1..].to_string();
    links
        .into_iter()
        .map(|stored| (stored.link.source, stored.link.target_file.map(inside)))
        .collect()
}

#[test]
fn a_scan_indexes_documents_beside_the_code() {
    let project = TestProject::copy_of("atlas");
    let indexer = project.indexer();
    // Six code files and four documents.
    assert_eq!(indexer.scan().files, 10);
    assert_eq!(indexer.status(), ready(&project, 10));

    let index = indexer.project().index();
    let using = |name: &str| -> Vec<String> {
        let root = project.root_text();
        let files = index.files_using_name(name).unwrap().into_iter();
        files
            .map(|file| file[root.len() + 1..].to_string())
            .collect()
    };
    assert_eq!(
        using("StatusIcon"),
        ["docs/guide.md", "docs/overview.md", "src/ui/Toolbar.tsx"]
    );
    assert_eq!(
        using("render_report"),
        ["docs/broken.md", "docs/guide.md", "tools/main.py"]
    );
    // A document declares nothing.
    let documents = [
        "docs/guide.md",
        "docs/overview.md",
        "docs/prose.md",
        "docs/broken.md",
    ];
    for name in ["StatusIcon", "render_report", "send"] {
        for found in index.declarations_named(name).unwrap() {
            assert!(documents
                .iter()
                .all(|document| !found.path.ends_with(document)));
        }
    }
}

#[test]
fn a_link_in_a_document_is_stored_with_the_file_it_leads_to() {
    let project = TestProject::copy_of("atlas");
    let indexer = project.scanned();
    assert_eq!(
        links_of(&indexer, &project, "docs/overview.md"),
        [(
            "../src/ui/StatusIcon.tsx#L3".to_string(),
            Some("src/ui/StatusIcon.tsx".to_string())
        )]
    );
    let importers = indexer
        .project()
        .index()
        .importers_of(&project.path("src/ui/StatusIcon.tsx"))
        .unwrap();
    let importers: Vec<&str> = importers
        .iter()
        .map(|stored| stored.file.as_str())
        .collect();
    assert!(importers.contains(&project.path("docs/overview.md").as_str()));
}

#[test]
fn a_link_to_a_missing_file_leads_nowhere_until_the_file_is_there() {
    let project = TestProject::copy_of("atlas");
    let indexer = project.scanned();
    // The link to a web page is not kept at all.
    let missing = "../tools/missing.py".to_string();
    assert_eq!(
        links_of(&indexer, &project, "docs/broken.md"),
        [(missing.clone(), None)]
    );

    project.write("tools/missing.py", "def old_report():\n    return 1\n");
    indexer.apply_changes(&[project.path("tools/missing.py")]);
    assert_eq!(
        links_of(&indexer, &project, "docs/broken.md"),
        [(missing, Some("tools/missing.py".to_string()))]
    );
}

#[test]
fn a_changed_or_deleted_document_is_taken_in() {
    let project = TestProject::copy_of("atlas");
    let indexer = project.scanned();
    let using = |name: &str| {
        let index = indexer.project().index();
        index.files_using_name(name).unwrap()
    };
    let prose = project.path("docs/prose.md");
    assert!(!using("StatusIcon").contains(&prose));

    project.write("docs/prose.md", "Now with `StatusIcon`.\n");
    indexer.apply_changes(std::slice::from_ref(&prose));
    assert!(using("StatusIcon").contains(&prose));

    project.remove("docs/prose.md");
    indexer.apply_changes(std::slice::from_ref(&prose));
    assert!(!using("StatusIcon").contains(&prose));
    assert_eq!(indexer.status(), ready(&project, 9));
}

#[test]
fn a_scan_leaves_the_text_the_editor_asked_about_where_it_is_kept() {
    let project = TestProject::copy();
    let indexer = project.indexer();
    let spec = LanguageSpec::for_path("open.ts").expect("a known extension");
    let read = |text: &str| FileSymbols::parse_shared(spec, text).expect("the source parses");
    let editor_text = "const kept_for_the_editor = 1;\n";
    // Other tests read files at the same time and may get in between, so one
    // of a few tries has to find the editor's text still kept after a scan
    // that read a file.
    let kept = (1..=50).any(|round| {
        let before = read(editor_text);
        let longer = format!("export const round = {};\n", "1".repeat(round));
        project.write("src/scanned.ts", &longer);
        assert!(indexer.scan().parsed >= 1);
        Arc::ptr_eq(&before, &read(editor_text))
    });
    assert!(kept);
}
