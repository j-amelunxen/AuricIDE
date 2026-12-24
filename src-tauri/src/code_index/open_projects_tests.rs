use super::CodeIndexState;
use crate::code_index::index_status::{IndexState, IndexStatus};
use crate::code_index::test_project::TestProject;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How many source files the fixture project has.
pub(crate) const FILES: usize = 16;

pub(crate) fn wait_for(state: &CodeIndexState, root: &str, reached: impl Fn(&IndexStatus) -> bool) {
    let deadline = Instant::now() + Duration::from_secs(30);
    while !reached(&state.status(root)) {
        assert!(Instant::now() < deadline, "the index did not get there");
        std::thread::sleep(Duration::from_millis(10));
    }
}

pub(crate) fn ready(root: &str, files: usize) -> IndexStatus {
    IndexStatus {
        project_root: root.to_string(),
        state: IndexState::Ready,
        indexed: files,
        total: files,
    }
}

#[test]
fn a_project_that_was_not_opened_is_idle_and_answers_in_the_file() {
    let state = CodeIndexState::default();
    assert_eq!(state.status("/workspace"), IndexStatus::idle("/workspace"));
    assert!(state.project(Some("/workspace")).is_none());
    assert!(state.project(None).is_none());
}

#[test]
fn opening_a_project_scans_it_in_the_background_and_reports_the_status() {
    let project = TestProject::copy();
    let root = project.root.to_string_lossy().into_owned();
    let seen: Arc<Mutex<Vec<IndexStatus>>> = Arc::default();
    let record = seen.clone();
    let state = CodeIndexState::default();
    state
        .open(&root, move |status| {
            record.lock().unwrap().push(status.clone())
        })
        .unwrap();
    wait_for(&state, &root, |status| *status == ready(&root, FILES));

    let seen = seen.lock().unwrap();
    assert_eq!(
        seen.first().map(|status| status.state),
        Some(IndexState::Scanning)
    );
    assert_eq!(seen.last(), Some(&ready(&root, FILES)));
    // The root is the same project with or without a slash at its end, and
    // the answer names it the way it was asked for.
    let with_slash = format!("{root}/");
    assert_eq!(state.status(&with_slash), ready(&with_slash, FILES));
}

#[test]
fn a_second_open_brings_the_index_up_to_date() {
    let project = TestProject::copy();
    let root = project.root.to_string_lossy().into_owned();
    let state = CodeIndexState::default();
    state.open(&root, |_| {}).unwrap();
    wait_for(&state, &root, |status| *status == ready(&root, FILES));

    // A change nobody reports: the file watcher follows the project that is
    // shown, and this one was left for another in the meantime.
    project.write("src/nowhere.ts", "export const missing = 1;\n");
    state.open(&format!("{root}/"), |_| {}).unwrap();
    wait_for(&state, &root, |status| *status == ready(&root, FILES + 1));

    let opened = state.project(Some(&root)).expect("the project is open");
    let found = opened.index().declarations_named("missing").unwrap();
    assert_eq!(found[0].path, project.path("src/nowhere.ts"));
}

#[test]
fn a_project_whose_index_cannot_be_opened_is_refused_without_a_panic() {
    let folder = tempfile::tempdir().unwrap();
    let not_a_folder = folder.path().join("file.txt");
    std::fs::write(&not_a_folder, "text").unwrap();
    let root = not_a_folder.to_string_lossy().into_owned();
    let state = CodeIndexState::default();
    assert!(state.open(&root, |_| {}).is_err());
    assert_eq!(state.status(&root), IndexStatus::idle(&root));
    assert!(state.project(Some(&root)).is_none());

    // Neither is an index started in whatever folder the app runs in.
    for not_a_project in ["", ".", "relative/folder", "/no/such/folder"] {
        assert!(
            state.open(not_a_project, |_| {}).is_err(),
            "{not_a_project:?}"
        );
    }
    assert!(!std::path::Path::new(".auric/code-index.db").exists());
}

#[test]
fn every_status_names_the_project_the_way_it_was_last_opened() {
    // The frontend compares the root of an event with its own string, byte
    // for byte, so the spelling it opened the project with is echoed.
    let project = TestProject::copy();
    let plain = project.root.to_string_lossy().into_owned();
    let with_slash = format!("{plain}/");
    let seen: Arc<Mutex<Vec<IndexStatus>>> = Arc::default();
    let record = seen.clone();
    let state = CodeIndexState::default();
    state
        .open(&with_slash, move |status| {
            record.lock().unwrap().push(status.clone())
        })
        .unwrap();
    let heard = |wanted: &IndexStatus| {
        let deadline = Instant::now() + Duration::from_secs(30);
        while seen.lock().unwrap().last() != Some(wanted) {
            assert!(Instant::now() < deadline, "{wanted:?} was not reported");
            std::thread::sleep(Duration::from_millis(10));
        }
    };
    heard(&ready(&with_slash, FILES));
    {
        let mut seen = seen.lock().unwrap();
        assert!(seen.len() >= 2);
        assert!(seen.iter().all(|status| status.project_root == with_slash));
        seen.clear();
    }

    // Opened again under another spelling: the project is scanned again, and
    // what is reported from now on carries the new spelling.
    state.open(&plain, |_| {}).unwrap();
    heard(&ready(&plain, FILES));
    project.write("src/added.ts", "export const added = 1;\n");
    state.files_changed(&[project.path("src/added.ts")]);
    heard(&ready(&plain, FILES + 1));
    let seen = seen.lock().unwrap();
    assert_eq!(seen[0].state, IndexState::Scanning);
    assert!(seen.iter().all(|status| status.project_root == plain));
}
