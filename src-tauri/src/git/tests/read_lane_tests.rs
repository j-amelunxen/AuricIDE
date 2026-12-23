use super::*;
use crate::git::commands::{git_branch_info, git_merge_state, git_status, git_worktree_list};
use crate::git::read_lane::{ReadLane, GIT_READS};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

/// Long enough for a task that can run to have run, short enough to wait out.
const SETTLE: Duration = Duration::from_millis(150);

/// The failure this lane exists for: a project with more repositories than
/// async workers. One worker and one read that does not return stand in for
/// it. Waits use std channels because a blocked worker also stops tokio's timer.
#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn a_read_that_does_not_return_leaves_the_async_worker_free() {
    let lane = Arc::new(ReadLane::new(1));
    let (release, gate) = mpsc::channel::<()>();
    let (started_tx, started) = mpsc::channel::<()>();

    let read = tokio::spawn({
        let lane = lane.clone();
        async move {
            lane.run(move || {
                let _ = started_tx.send(());
                let _ = gate.recv();
            })
            .await
        }
    });
    started
        .recv_timeout(Duration::from_secs(5))
        .expect("the read must start");

    let (answered_tx, answered) = mpsc::channel::<()>();
    tokio::spawn(async move {
        let _ = answered_tx.send(());
    });
    let other_command_ran = answered.recv_timeout(Duration::from_secs(2)).is_ok();

    release.send(()).unwrap();
    read.await.unwrap().unwrap();
    assert!(
        other_command_ran,
        "another command must run while a git read is still busy"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn reads_beyond_the_limit_wait_for_a_free_slot() {
    let lane = Arc::new(ReadLane::new(2));
    let running = Arc::new(AtomicUsize::new(0));
    let most_at_once = Arc::new(AtomicUsize::new(0));
    let (started_tx, started) = mpsc::channel::<()>();
    let (release, gate) = mpsc::channel::<()>();
    let gate = Arc::new(Mutex::new(gate));

    let reads: Vec<_> = (0..5)
        .map(|_| {
            let (lane, running, most_at_once) =
                (lane.clone(), running.clone(), most_at_once.clone());
            let (started_tx, gate) = (started_tx.clone(), gate.clone());
            tokio::spawn(async move {
                lane.run(move || {
                    let now = running.fetch_add(1, Ordering::SeqCst) + 1;
                    most_at_once.fetch_max(now, Ordering::SeqCst);
                    let _ = started_tx.send(());
                    let _ = gate.lock().unwrap().recv();
                    running.fetch_sub(1, Ordering::SeqCst);
                })
                .await
            })
        })
        .collect();

    for _ in 0..2 {
        started
            .recv_timeout(Duration::from_secs(5))
            .expect("two reads must start");
    }
    assert!(
        started.recv_timeout(SETTLE).is_err(),
        "a third read must wait while two are running"
    );

    for _ in 0..5 {
        release.send(()).unwrap();
    }
    for read in reads {
        read.await.unwrap().unwrap();
    }
    assert_eq!(most_at_once.load(Ordering::SeqCst), 2);
}

/// The reads the frontend sends once per repository must go through the lane.
/// With every slot taken none of them may answer; a command that ran its
/// libgit2 call inline would answer at once.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_per_repository_reads_wait_for_a_slot_in_the_lane() {
    let dir = TempDir::new().unwrap();
    let path = committed_repo(&dir);

    let slots = GIT_READS.hold_all().await;
    let status = tokio::spawn(git_status(path.clone()));
    let branch = tokio::spawn(git_branch_info(path.clone()));
    let worktrees = tokio::spawn(git_worktree_list(path.clone()));
    let merge = tokio::spawn(git_merge_state(path.clone()));
    std::thread::sleep(SETTLE);
    let answered_early = [
        ("git_status", status.is_finished()),
        ("git_branch_info", branch.is_finished()),
        ("git_worktree_list", worktrees.is_finished()),
        ("git_merge_state", merge.is_finished()),
    ]
    .into_iter()
    .filter(|(_, finished)| *finished)
    .map(|(name, _)| name)
    .collect::<Vec<_>>();
    drop(slots);

    assert!(status.await.unwrap().is_ok());
    assert!(branch.await.unwrap().is_ok());
    assert!(worktrees.await.unwrap().is_ok());
    assert!(merge.await.unwrap().is_ok());
    assert_eq!(
        answered_early,
        Vec::<&str>::new(),
        "these commands ran outside the git read lane"
    );
}
