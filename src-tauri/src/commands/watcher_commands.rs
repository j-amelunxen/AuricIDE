use super::fs_utils::{birth_time_of_file, should_filter_watcher_path, visit_file_birth_times};
use crate::recent_creations::RecentCreations;
use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Emitter;

/// Batches of file changes under a watched directory.
pub const FILE_EVENTS_EVENT: &str = "file-events";

/// The seeding walk finished and folder dates can be read from the cache.
pub const FOLDER_DATES_READY_EVENT: &str = "folder-dates-ready";

/// How long a burst of filesystem events is collected before it crosses to
/// the webview as one message. The frontend debounces its tree refresh at
/// 300 ms anyway; this only stops a build or an agent from sending one IPC
/// message per touched path.
const BATCH_WINDOW: Duration = Duration::from_millis(150);

pub struct WatcherState {
    pub watchers: Mutex<HashMap<String, RecommendedWatcher>>,
}

impl Default for WatcherState {
    fn default() -> Self {
        Self {
            watchers: Mutex::new(HashMap::new()),
        }
    }
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileEvent {
    pub path: String,
    /// The event changed a file's bytes or metadata, never which paths exist.
    /// Anything unrecognised is not content-only: guessing wrong that way
    /// costs a slower refresh, the other way a file list missing a new file.
    pub content_only: bool,
    /// Whether the path existed when the batch was sent. Lets the frontend
    /// tell a rename over an existing file (a save) from a path appearing or
    /// vanishing, without a stat of its own.
    pub exists: bool,
}

/// One raw watcher event: path and whether it only touched content.
pub type RawFileEvent = (String, bool);

/// Whether a notify event changes a file's bytes or metadata only.
pub fn is_content_only(kind: &notify::EventKind) -> bool {
    use notify::event::ModifyKind;
    matches!(
        kind,
        notify::EventKind::Modify(ModifyKind::Data(_) | ModifyKind::Metadata(_))
            | notify::EventKind::Access(_)
    )
}

/// Turns a collected burst into what the webview receives: exact repeats
/// dropped (first occurrence keeps its place), and each path's existence
/// asked once. A content-only and a structural event for the same path both
/// stay: the frontend decides what a structural one means.
pub fn finish_batch(raw: Vec<RawFileEvent>, exists: impl Fn(&str) -> bool) -> Vec<FileEvent> {
    let mut seen = HashSet::new();
    let mut known: HashMap<String, bool> = HashMap::new();
    let mut out = Vec::new();
    for (path, content_only) in raw {
        if !seen.insert((path.clone(), content_only)) {
            continue;
        }
        let present = *known.entry(path.clone()).or_insert_with(|| exists(&path));
        out.push(FileEvent {
            path,
            content_only,
            exists: present,
        });
    }
    out
}

/// Collects events for `BATCH_WINDOW` after the first one of a burst, then
/// dates the files and emits the whole burst as one `file-events` message.
/// Ends when the watcher (the only sender) is dropped.
fn run_batcher(rx: Receiver<RawFileEvent>, app: tauri::AppHandle, recent: Arc<RecentCreations>) {
    while let Ok(first) = rx.recv() {
        let mut raw = vec![first];
        let deadline = Instant::now() + BATCH_WINDOW;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match rx.recv_timeout(left) {
                Ok(event) => raw.push(event),
                Err(RecvTimeoutError::Timeout | RecvTimeoutError::Disconnected) => break,
            }
        }
        let batch = finish_batch(raw, |path| Path::new(path).symlink_metadata().is_ok());
        for event in batch.iter().filter(|e| e.exists) {
            // Carry the folder dating forward instead of letting the next
            // directory read rebuild it by walking the subtree.
            if let Some(created) = birth_time_of_file(Path::new(&event.path)) {
                recent.note_file(&event.path, created);
            }
        }
        let changed = batch.iter().map(|event| event.path.clone()).collect();
        let _ = app.emit(FILE_EVENTS_EVENT, batch);
        // The same batch keeps the code index of the project current.
        crate::code_index::commands::files_changed(&app, changed);
    }
}

#[tauri::command]
pub async fn watch_directory(
    path: String,
    state: tauri::State<'_, WatcherState>,
    recent: tauri::State<'_, Arc<RecentCreations>>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let mut watchers = state.watchers.lock().unwrap();
    if watchers.contains_key(&path) {
        return Ok(());
    }

    let path_clone = path.clone();
    let (tx, rx) = mpsc::channel::<RawFileEvent>();
    let recent_for_events = recent.inner().clone();
    let app_for_ready = app.clone();
    std::thread::spawn(move || run_batcher(rx, app, recent_for_events));

    // Opened before the watcher is armed, so no event can arrive while the root
    // is unknown and be dropped. It closes when the seeding walk lands below.
    // Until then `newest_by_child` reports "unknown" and a read leaves folder
    // dates empty. It does not start a second walk.
    recent.begin_seeding(&path);

    let mut watcher = RecommendedWatcher::new(
        move |res: notify::Result<notify::Event>| {
            if let Ok(event) = res {
                let content_only = is_content_only(&event.kind);
                for p in event.paths {
                    let path_str = p.to_string_lossy().to_string();
                    if should_filter_watcher_path(&path_str) {
                        continue;
                    }
                    // The batcher only stops once this sender is dropped
                    // with the watcher, so a failed send means shutdown.
                    let _ = tx.send((path_str, content_only));
                }
            }
        },
        Config::default().with_poll_interval(std::time::Duration::from_millis(500)),
    )
    .map_err(|e| e.to_string())?;

    watcher
        .watch(Path::new(&path), RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    watchers.insert(path_clone, watcher);
    drop(watchers);

    let recent_for_seed = recent.inner().clone();
    let root = path.clone();
    tauri::async_runtime::spawn(async move {
        let root_done = root.clone();
        let walked = tauri::async_runtime::spawn_blocking(move || {
            let walk_root = root.clone();
            recent_for_seed.seed_scanned(&root, |stamp| {
                visit_file_birth_times(Path::new(&walk_root), |file, created| {
                    stamp(file, created);
                });
            });
        })
        .await;
        if walked.is_ok() {
            let _ = app_for_ready.emit(FOLDER_DATES_READY_EVENT, root_done);
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn unwatch_directory(
    path: String,
    state: tauri::State<'_, WatcherState>,
    recent: tauri::State<'_, Arc<RecentCreations>>,
) -> Result<(), String> {
    let mut watchers = state.watchers.lock().unwrap();
    if let Some(mut watcher) = watchers.remove(&path) {
        watcher
            .unwatch(Path::new(&path))
            .map_err(|e| e.to_string())?;
    }
    recent.forget_root(&path);
    Ok(())
}
