//! How far the index of a project is, and how often its listener hears of
//! it.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The progress of a scan is reported this often at most. Every report is an
/// event to the window, which writes it to its store.
pub(super) const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IndexState {
    /// No scan has run for the project.
    Idle,
    Scanning,
    Ready,
}

/// How far the index of a project is. The same value answers
/// `code_index_status` and travels with the `code-index-status` event, so it
/// names its project: a window ignores the events of other projects.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatus {
    pub project_root: String,
    pub state: IndexState,
    /// Files whose entry is current.
    pub indexed: usize,
    /// Files the project has in the supported languages.
    pub total: usize,
}

impl IndexStatus {
    pub fn idle(project_root: &str) -> Self {
        Self {
            project_root: project_root.to_string(),
            state: IndexState::Idle,
            indexed: 0,
            total: 0,
        }
    }

    /// The same status under another spelling of the project root.
    pub fn named(&self, project_root: &str) -> Self {
        Self {
            project_root: project_root.to_string(),
            ..self.clone()
        }
    }
}

/// The status of one index with the listener that is told when it changes.
pub(super) struct ReportedStatus {
    status: Mutex<IndexStatus>,
    on_status: Box<dyn Fn(&IndexStatus) + Send + Sync>,
    /// When the listener last heard of the status.
    reported: Mutex<Instant>,
}

impl ReportedStatus {
    pub(super) fn new(
        project_root: &str,
        on_status: impl Fn(&IndexStatus) + Send + Sync + 'static,
    ) -> Self {
        Self {
            status: Mutex::new(IndexStatus::idle(project_root)),
            on_status: Box::new(on_status),
            reported: Mutex::new(Instant::now()),
        }
    }

    pub(super) fn current(&self) -> IndexStatus {
        self.status.lock().unwrap().clone()
    }

    /// Changes the status and tells the listener.
    pub(super) fn set(&self, change: impl FnOnce(&mut IndexStatus)) {
        self.change(change, Duration::ZERO);
    }

    /// Counts files a scan has stored. The listener hears of it only now and
    /// then; the end of the scan is told in any case.
    pub(super) fn progress(&self, stored: usize) {
        let count = |status: &mut IndexStatus| {
            if status.state == IndexState::Scanning {
                status.indexed += stored;
            }
        };
        self.change(count, PROGRESS_INTERVAL);
    }

    /// Changes the status and tells the listener, unless it heard of the
    /// status less than `quiet` ago.
    fn change(&self, change: impl FnOnce(&mut IndexStatus), quiet: Duration) {
        let status = {
            let mut status = self.status.lock().unwrap();
            let before = status.clone();
            change(&mut status);
            if *status == before {
                return;
            }
            status.clone()
        };
        {
            let mut reported = self.reported.lock().unwrap();
            if reported.elapsed() < quiet {
                return;
            }
            *reported = Instant::now();
        }
        (self.on_status)(&status);
    }
}

#[cfg(test)]
#[path = "index_status_tests.rs"]
mod tests;
