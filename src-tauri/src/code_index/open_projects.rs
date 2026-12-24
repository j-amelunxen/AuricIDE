//! The projects whose index is open, each with the thread that keeps its
//! index current.

use super::index_status::IndexStatus;
use super::indexer::Indexer;
use super::project::Project;
use std::collections::HashMap;
use std::path::Path;
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};

/// The projects whose index is open, by project root as it was opened. An
/// index is opened once and stays for the life of the app. Its file watcher
/// does not: it follows the project that is shown, so a project that is
/// opened again is scanned again.
#[derive(Default)]
pub struct CodeIndexState {
    open: Mutex<HashMap<String, OpenIndex>>,
}

struct OpenIndex {
    indexer: Arc<Indexer>,
    /// The project root as the caller last spelled it. Every status that is
    /// reported carries it, because the window compares it with its own.
    spelled: Arc<Mutex<String>>,
    /// What the thread that keeps the index current has to do next.
    work: Sender<Work>,
}

enum Work {
    /// Compare every file of the project with the index.
    Scan,
    /// Take in a batch of changed paths.
    Changes(Vec<String>),
}

fn key(project_root: &str) -> &str {
    match project_root.trim_end_matches('/') {
        "" => project_root,
        trimmed => trimmed,
    }
}

impl CodeIndexState {
    /// Opens the index of a project and starts a scan on a thread of its
    /// own. The same thread takes in file changes afterwards, one batch at a
    /// time. A project that is open already is scanned again, because nobody
    /// reported what changed in it while another project was shown.
    pub fn open(
        &self,
        project_root: &str,
        on_status: impl Fn(&IndexStatus) + Send + Sync + 'static,
    ) -> Result<(), String> {
        let root = key(project_root);
        if self.scan_again(root, project_root) {
            return Ok(());
        }
        // An index is written into the folder, so it has to be one, and a
        // relative path would mean a different folder on another day.
        if !Path::new(root).is_absolute() || !Path::new(root).is_dir() {
            return Err("not a project folder".to_string());
        }
        let spelled = Arc::new(Mutex::new(project_root.to_string()));
        let asked = spelled.clone();
        let relabelled = move |status: &IndexStatus| {
            let root = asked.lock().unwrap().clone();
            on_status(&status.named(&root));
        };
        // The index file is opened before the lock is taken. SQLite waits
        // for a file that is busy, and the questions about every other
        // project would wait with it.
        let indexer = Arc::new(Indexer::open(Path::new(root), relabelled)?);
        let mut open = self.open.lock().unwrap();
        if open.contains_key(root) {
            // Another call was faster.
            drop(open);
            self.scan_again(root, project_root);
            return Ok(());
        }
        // The same folder under another spelling, through a link or in
        // another letter case, gives way: one index file has one writer.
        let real_root = indexer.project().real_root();
        open.retain(|_, other| other.indexer.project().real_root() != real_root);

        let (work, incoming) = mpsc::channel::<Work>();
        let worker = indexer.clone();
        std::thread::spawn(move || {
            for work in incoming {
                match work {
                    Work::Scan => {
                        worker.scan();
                    }
                    Work::Changes(batch) => worker.apply_changes(&batch),
                }
            }
        });
        let _ = work.send(Work::Scan);
        let opened = OpenIndex {
            indexer,
            spelled,
            work,
        };
        open.insert(root.to_string(), opened);
        Ok(())
    }

    /// Has a project that is open scanned again, under the spelling it is
    /// asked for now. `false` when it is not open.
    fn scan_again(&self, root: &str, project_root: &str) -> bool {
        let open = self.open.lock().unwrap();
        let Some(open) = open.get(root) else {
            return false;
        };
        *open.spelled.lock().unwrap() = project_root.to_string();
        // The receiving thread lives as long as the project is open.
        let _ = open.work.send(Work::Scan);
        true
    }

    pub fn status(&self, project_root: &str) -> IndexStatus {
        let open = self.open.lock().unwrap();
        open.get(key(project_root)).map_or_else(
            || IndexStatus::idle(project_root),
            |open| open.indexer.status().named(project_root),
        )
    }

    /// The open project at this root, to answer questions across its files.
    pub fn project(&self, project_root: Option<&str>) -> Option<Arc<Project>> {
        let open = self.open.lock().unwrap();
        let open = open.get(key(project_root?))?;
        Some(open.indexer.project().clone())
    }

    /// Hands changed paths to every open project they lie in, spelled the
    /// way that project was opened.
    pub fn files_changed(&self, paths: &[String]) {
        for open in self.open.lock().unwrap().values() {
            let project = open.indexer.project();
            let inside: Vec<String> = paths
                .iter()
                .filter_map(|path| project.spelling_of(path))
                .collect();
            if !inside.is_empty() {
                let _ = open.work.send(Work::Changes(inside));
            }
        }
    }
}

#[cfg(test)]
#[path = "open_projects_tests.rs"]
pub(super) mod tests;
