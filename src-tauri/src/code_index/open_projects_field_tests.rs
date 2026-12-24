//! Several projects, several threads, and other spellings of a root.

use super::index_status::IndexState;
use super::navigator::Navigator;
use super::open_projects::tests::wait_for;
use super::open_projects::CodeIndexState;
use super::test_sandbox::Sandbox;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::sync::mpsc;
use std::time::{Duration, Instant};

const FILES: [(&str, &str); 2] = [
    ("a.ts", "export const sum = 1;\n"),
    ("b.ts", "import { sum } from './a';\nsum;\n"),
];

fn is_ready(state: &CodeIndexState, root: &str, files: usize) {
    wait_for(state, root, |status| {
        status.state == IndexState::Ready && status.indexed == files
    });
}

#[test]
fn projects_that_are_switched_quickly_all_get_ready() {
    let projects: Vec<Sandbox> = (0..6).map(|_| Sandbox::with(&FILES)).collect();
    let state = CodeIndexState::default();
    for _ in 0..5 {
        for project in &projects {
            state.open(&project.path(""), |_| {}).unwrap();
        }
    }
    for project in &projects {
        is_ready(&state, &project.path(""), 2);
    }
}

#[test]
fn questions_changes_and_scans_at_the_same_time_end_with_the_right_answer() {
    let project = Sandbox::with(&FILES);
    let state = CodeIndexState::default();
    let root = project.root.to_string_lossy().into_owned();
    state.open(&root, |_| {}).unwrap();
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                for _ in 0..60 {
                    let open = state.project(Some(&root)).unwrap();
                    let navigator = Navigator::in_project(&open);
                    navigator
                        .usages(&project.path("a.ts"), FILES[0].1, 13)
                        .unwrap();
                    navigator
                        .atlas(&project.path("a.ts"), FILES[0].1, 13)
                        .unwrap();
                }
            });
        }
        scope.spawn(|| {
            for n in 0..60 {
                let name = format!("n{n}.ts");
                project.write(&name, "import { sum } from './a';\nsum;\n");
                state.files_changed(&[project.path(&name)]);
                if n % 20 == 0 {
                    state.open(&root, |_| {}).unwrap();
                }
            }
        });
    });
    is_ready(&state, &root, 62);
    let open = state.project(Some(&root)).unwrap();
    let found = Navigator::in_project(&open).usages(&project.path("a.ts"), FILES[0].1, 13);
    assert_eq!(found.unwrap().locations.len(), 61);
}

/// What the watcher of the app reports for a file written below `root`.
fn reported(root: &str, write: impl FnOnce()) -> Vec<String> {
    let (tx, rx) = mpsc::channel();
    let mut watcher = RecommendedWatcher::new(
        move |event: notify::Result<notify::Event>| {
            for path in event.into_iter().flat_map(|event| event.paths) {
                let _ = tx.send(path.to_string_lossy().into_owned());
            }
        },
        notify::Config::default(),
    )
    .unwrap();
    watcher
        .watch(std::path::Path::new(root), RecursiveMode::Recursive)
        .unwrap();
    std::thread::sleep(Duration::from_millis(300));
    write();
    let deadline = Instant::now() + Duration::from_secs(5);
    let mut paths = Vec::new();
    while let Ok(path) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        let last = path.ends_with("new.ts");
        paths.push(path);
        if last {
            break;
        }
    }
    paths
}

fn a_change_arrives_when_opened_as(project: &Sandbox, root: &str) {
    let state = CodeIndexState::default();
    state.open(root, |_| {}).unwrap();
    is_ready(&state, root, 2);
    let paths = reported(root, || {
        project.write("new.ts", "export const fresh = 1;\n")
    });
    println!("opened as {root}, reported {paths:?}");
    state.files_changed(&paths);
    let deadline = Instant::now() + Duration::from_secs(3);
    let open = state.project(Some(root)).unwrap();
    while open.index().declarations_named("fresh").unwrap().is_empty() {
        assert!(
            Instant::now() < deadline,
            "the change never reached the index"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
    // Answers name the file the way the project was opened: the editor
    // compares that text with the paths of its own files.
    let stored = open.index().declarations_named("fresh").unwrap();
    assert_eq!(stored[0].path, format!("{root}/new.ts"));
}

#[test]
fn a_project_opened_by_its_real_path_takes_in_changes() {
    let project = Sandbox::with(&FILES);
    let real = std::fs::canonicalize(&project.root).unwrap();
    a_change_arrives_when_opened_as(&project, &real.to_string_lossy());
}

#[test]
fn a_project_opened_through_a_symlink_takes_in_changes() {
    let project = Sandbox::with(&FILES);
    let link = project.around().join("link");
    std::os::unix::fs::symlink(&project.root, &link).unwrap();
    a_change_arrives_when_opened_as(&project, &link.to_string_lossy());
}

#[test]
fn a_project_opened_in_another_letter_case_takes_in_changes() {
    let project = Sandbox::with(&FILES);
    let real = std::fs::canonicalize(&project.root).unwrap();
    let other = real.with_file_name("PROJECT");
    if !other.is_dir() {
        return;
    }
    a_change_arrives_when_opened_as(&project, &other.to_string_lossy());
}

/// One project whose index file is locked: how long do questions about
/// another project wait?
#[test]
fn a_locked_index_does_not_hold_up_another_project() {
    let (busy, other) = (Sandbox::with(&FILES), Sandbox::with(&FILES));
    drop(busy.scanned());
    let state = CodeIndexState::default();
    let other_root = other.root.to_string_lossy().into_owned();
    state.open(&other_root, |_| {}).unwrap();
    is_ready(&state, &other_root, 2);
    let lock = rusqlite::Connection::open(busy.path(".auric/code-index.db")).unwrap();
    lock.execute_batch(
        "PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; UPDATE files SET size = size;",
    )
    .unwrap();
    std::thread::scope(|scope| {
        scope.spawn(|| {
            let start = Instant::now();
            let opened = state.open(&busy.path(""), |_| {}).is_ok();
            println!(
                "locked project: open took {:?}, ok {opened}",
                start.elapsed()
            );
        });
        std::thread::sleep(Duration::from_millis(200));
        let start = Instant::now();
        state.project(Some(&other_root)).unwrap();
        let waited = start.elapsed();
        println!("a question about the other project waited {waited:?}");
        assert!(waited < Duration::from_secs(1), "waited {waited:?}");
    });
}

/// One index file has one writer: a folder that is opened under a second
/// spelling is the same project, and the first spelling gives way.
#[test]
fn a_folder_opened_under_another_spelling_is_one_project() {
    let project = Sandbox::with(&FILES);
    let real = std::fs::canonicalize(&project.root).unwrap();
    let real = real.to_string_lossy().into_owned();
    let link = project.around().join("link");
    std::os::unix::fs::symlink(&project.root, &link).unwrap();
    let link = link.to_string_lossy().into_owned();
    let state = CodeIndexState::default();
    state.open(&real, |_| {}).unwrap();
    is_ready(&state, &real, 2);
    state.open(&link, |_| {}).unwrap();
    is_ready(&state, &link, 2);
    assert!(state.project(Some(&real)).is_none());
    let open = state.project(Some(&link)).unwrap();
    let found = Navigator::in_project(&open)
        .usages(&format!("{link}/a.ts"), FILES[0].1, 13)
        .unwrap()
        .locations;
    let paths: Vec<&str> = found.iter().map(|found| found.path.as_str()).collect();
    assert_eq!(paths, [format!("{link}/b.ts")]);
}
