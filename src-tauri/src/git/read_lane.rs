//! Where the git reads run that the frontend sends once per repository.
//!
//! Status, branch, worktrees and merge state are asked for every repository
//! at once. A `#[tauri::command(async)] fn` runs its body on one of tokio's
//! async workers, and there are only as many of those as CPU cores. In a
//! project with more repositories than workers the reads held every worker,
//! so each other command waited for the whole batch to end — an expanded
//! folder stayed empty for minutes although its listing takes milliseconds.
//!
//! Reads sent through this lane run on the blocking pool instead, a few at a
//! time. The rest wait as parked futures and occupy no thread, so the pool
//! stays free for directory listings and file walks however many repositories
//! a project has.

use tokio::sync::Semaphore;

/// Reads running at the same time. Measured on 124 repositories and 10 cores:
/// 4 at a time finish the batch in 8.9 s against 5.6 s unbounded, and unbounded
/// asks the blocking pool for one thread per read.
const GIT_READS_AT_ONCE: u32 = 4;

pub(crate) struct ReadLane {
    slots: Semaphore,
    #[cfg(test)]
    limit: u32,
}

impl ReadLane {
    pub(crate) const fn new(limit: u32) -> Self {
        Self {
            slots: Semaphore::const_new(limit as usize),
            #[cfg(test)]
            limit,
        }
    }

    /// Runs `job` on the blocking pool once a slot is free.
    pub(crate) async fn run<T: Send + 'static>(
        &self,
        job: impl FnOnce() -> T + Send + 'static,
    ) -> Result<T, String> {
        let _slot = self
            .slots
            .acquire()
            .await
            .map_err(|e| format!("Git read lane is closed: {e}"))?;
        tokio::task::spawn_blocking(job)
            .await
            .map_err(|e| format!("Git read aborted: {e}"))
    }

    /// Takes every slot, so a test can see which commands wait for one.
    #[cfg(test)]
    pub(crate) async fn hold_all(&self) -> tokio::sync::SemaphorePermit<'_> {
        self.slots
            .acquire_many(self.limit)
            .await
            .expect("the lane is never closed")
    }
}

pub(crate) static GIT_READS: ReadLane = ReadLane::new(GIT_READS_AT_ONCE);
