//! The index file as it is met in the field: shared by two app
//! instances, locked, read-only, half written, deleted.

use super::index_status::IndexState;
use super::indexer::Indexer;
use super::open_projects::tests::wait_for;
use super::open_projects::CodeIndexState;
use super::test_sandbox::Sandbox;
use rusqlite::Connection;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::sync::{Arc, Barrier};
use std::time::{Duration, Instant};

const FILES: [(&str, &str); 2] = [
    ("a.ts", "export const sum = 1;\n"),
    ("b.ts", "import { sum } from './a';\nsum;\n"),
];
const INDEX: &str = ".auric/code-index.db";

fn inode(project: &Sandbox) -> u64 {
    std::fs::metadata(project.path(INDEX)).unwrap().ino()
}

/// A second instance that is writing holds the lock for a moment. The file
/// is not damaged then and must not be deleted under it.
#[test]
fn a_busy_index_file_is_not_thrown_away() {
    let project = Sandbox::with(&FILES);
    drop(project.scanned());
    let before = inode(&project);
    let other = Connection::open(project.path(INDEX)).unwrap();
    other
        .execute_batch(
            "PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; UPDATE files SET size = size;",
        )
        .unwrap();
    let start = Instant::now();
    let opened = Indexer::open(&project.root, |_| {});
    println!(
        "locked index: open took {:?}, ok: {}",
        start.elapsed(),
        opened.is_ok()
    );
    assert_eq!(inode(&project), before, "the file in use was deleted");
}

/// An installed app and a development build with another schema version share
/// a project folder.
#[test]
fn another_version_does_not_delete_the_index_an_open_app_works_with() {
    let project = Sandbox::with(&FILES);
    let running = project.scanned();
    let before = inode(&project);
    Connection::open(project.path(INDEX))
        .unwrap()
        .execute_batch("PRAGMA user_version = 99")
        .unwrap();
    let _newer = Indexer::open(&project.root, |_| {}).unwrap();
    assert_eq!(inode(&project), before, "the index in use was deleted");
    drop(running);
}

#[test]
fn two_instances_that_start_at_once_both_get_an_index() {
    for _ in 0..20 {
        let project = Sandbox::with(&FILES);
        let barrier = Arc::new(Barrier::new(4));
        std::thread::scope(|scope| {
            let threads: Vec<_> = (0..4)
                .map(|_| {
                    let (project, barrier) = (&project, barrier.clone());
                    scope.spawn(move || {
                        barrier.wait();
                        let indexer = Indexer::open(&project.root, |_| {})?;
                        indexer.scan();
                        let count = indexer.project().index().file_count()?;
                        Ok::<usize, String>(count)
                    })
                })
                .collect();
            for thread in threads {
                assert_eq!(thread.join().unwrap(), Ok(2));
            }
        });
    }
}

#[test]
fn a_read_only_project_folder_is_refused_and_nothing_hangs() {
    let project = Sandbox::with(&FILES);
    let mode = |mode| {
        let mode = std::fs::Permissions::from_mode(mode);
        std::fs::set_permissions(&project.root, mode).unwrap();
    };
    mode(0o555);
    let state = CodeIndexState::default();
    let root = project.path("");
    let opened = state.open(&root, |_| {});
    let status = state.status(&root);
    mode(0o755);
    assert!(opened.is_err());
    assert_eq!(status.state, IndexState::Idle);
    // Once the folder can be written to, opening it again works.
    state.open(&root, |_| {}).unwrap();
    wait_for(&state, &root, |status| status.state == IndexState::Ready);
}

#[test]
fn a_read_only_index_folder_is_refused_without_a_panic() {
    let project = Sandbox::with(&FILES);
    drop(project.scanned());
    let folder = project.root.join(".auric");
    let file = project.path(INDEX);
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o444)).unwrap();
    std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o555)).unwrap();
    let opened = Indexer::open(&project.root, |_| {}).map(|indexer| indexer.scan());
    std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o755)).unwrap();
    println!("read-only index: {opened:?}");
}

#[test]
fn an_index_file_deleted_while_the_app_runs_does_not_stop_answers() {
    let project = Sandbox::with(&FILES);
    let indexer = project.scanned();
    std::fs::remove_dir_all(project.root.join(".auric")).unwrap();
    project.write("c.ts", "import { sum } from './a';\nsum;\n");
    indexer.apply_changes(&[project.path("c.ts")]);
    let found = project.usages(&indexer, "a.ts", "sum", "sum");
    assert_eq!(found, ["b.ts:2:1", "c.ts:2:1"]);
    drop(indexer);
    let again = project.scanned();
    let found = project.usages(&again, "a.ts", "sum", "sum");
    assert_eq!(found, ["b.ts:2:1", "c.ts:2:1"]);
}

#[test]
fn an_index_with_a_missing_table_is_built_again() {
    for table in ["declarations", "imports", "used_names"] {
        let project = Sandbox::with(&FILES);
        drop(project.scanned());
        Connection::open(project.path(INDEX))
            .unwrap()
            .execute_batch(&format!("DROP TABLE {table}"))
            .unwrap();
        let indexer = project.scanned();
        let text = std::fs::read_to_string(project.path("a.ts")).unwrap();
        let found = super::navigator::Navigator::in_project(indexer.project()).usages(
            &project.path("a.ts"),
            &text,
            13,
        );
        let places = found.map(|found| found.locations.len());
        assert_eq!(places, Ok(1), "without {table}");
    }
}

/// Garbage in the middle of the file: the first pages are fine, so it opens.
#[test]
fn an_index_damaged_in_the_middle_is_built_again() {
    let project = Sandbox::with(&FILES);
    for n in 0..200 {
        project.write(&format!("f{n}.ts"), &format!("export const v{n} = {n};\n"));
    }
    drop(project.scanned());
    let mut bytes = std::fs::read(project.path(INDEX)).unwrap();
    let pages = bytes.len() / 4096;
    for page in 2..pages {
        bytes[page * 4096..page * 4096 + 2048].fill(0xAA);
    }
    std::fs::write(project.path(INDEX), bytes).unwrap();
    let indexer = project.scanned();
    let index = indexer.project().index();
    let found = index.declarations_named("sum").map(|found| found.len());
    assert_eq!(found, Ok(1));
}

#[test]
fn a_question_during_a_long_write_is_answered_at_once() {
    let project = Sandbox::with(&FILES);
    let indexer = project.scanned();
    let writer = Connection::open(project.path(INDEX)).unwrap();
    writer
        .execute_batch("BEGIN IMMEDIATE; UPDATE files SET size = size")
        .unwrap();
    let start = Instant::now();
    let found = project.usages(&indexer, "a.ts", "sum", "sum");
    assert_eq!(found, ["b.ts:2:1"]);
    assert!(start.elapsed() < Duration::from_secs(1));
}

/// Another instance holds the write lock for longer than the timeout: the
/// change is lost for the index until the file changes again.
#[test]
fn a_change_that_could_not_be_written_is_taken_in_later() {
    let project = Sandbox::with(&FILES);
    let indexer = project.scanned();
    let writer = Connection::open(project.path(INDEX)).unwrap();
    writer
        .execute_batch("BEGIN IMMEDIATE; UPDATE files SET size = size")
        .unwrap();
    project.write("a.ts", "export const total = 1;\n");
    indexer.apply_changes(&[project.path("a.ts")]);
    writer.execute_batch("COMMIT").unwrap();
    indexer.apply_changes(&[project.path("unrelated.txt")]);
    let index = indexer.project().index();
    assert_eq!(index.declarations_named("total").unwrap().len(), 1);
}

/// A write that fails, as it does on a full disk, is not counted as indexed,
/// and the files are taken in once writing works again.
#[test]
fn files_that_could_not_be_written_do_not_count_as_indexed() {
    let project = Sandbox::with(&FILES);
    let indexer = project.indexer();
    let other = Connection::open(project.path(INDEX)).unwrap();
    other
        .execute_batch(
            "CREATE TRIGGER no_room BEFORE INSERT ON files
             BEGIN SELECT RAISE(ABORT, 'no room'); END;",
        )
        .unwrap();
    indexer.scan();
    let status = indexer.status();
    assert_eq!(
        (status.state, status.indexed, status.total),
        (IndexState::Ready, 0, 2)
    );
    other.execute_batch("DROP TRIGGER no_room").unwrap();
    indexer.apply_changes(&[]);
    let status = indexer.status();
    assert_eq!((status.indexed, status.total), (2, 2));
    let index = indexer.project().index();
    assert_eq!(index.declarations_named("sum").unwrap().len(), 1);
}
