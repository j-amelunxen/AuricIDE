//! The Tauri commands of the code navigation. Each one hands the editor's
//! current text to the [`Navigator`]; parsing a large file takes a moment, so
//! it runs off the async workers.

use super::answers::{AtlasView, CodeLocation, Occurrences, Usages};
use super::index_status::IndexStatus;
use super::languages::LanguageSpec;
use super::navigator::Navigator;
use super::open_projects::CodeIndexState;
use super::project::Project;
use std::sync::Arc;
use tauri::{Emitter, Manager};

/// The index of a project changed state or made progress. Carries an
/// [`IndexStatus`].
pub const STATUS_EVENT: &str = "code-index-status";

/// Called by the file watcher with every batch of changes it reports.
pub fn files_changed(app: &tauri::AppHandle, paths: Vec<String>) {
    if let Some(state) = app.try_state::<CodeIndexState>() {
        state.files_changed(&paths);
    }
}

async fn off_the_workers<T: Send + 'static>(
    project: Option<Arc<Project>>,
    question: impl FnOnce(&Navigator) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let navigator = match &project {
            Some(project) => Navigator::in_project(project),
            None => Navigator::in_file(),
        };
        question(&navigator)
    })
    .await
    .map_err(|error| format!("Code navigation aborted: {error}"))?
}

/// The file extensions the navigation works for, lower case and without a dot.
#[tauri::command]
pub fn code_languages() -> Vec<&'static str> {
    LanguageSpec::navigable_extensions()
}

/// The other places in the file that mean the name at `offset`. `None` when
/// the offset is not on a name or the file type is not supported.
#[tauri::command]
pub async fn code_occurrences(
    path: String,
    text: String,
    offset: usize,
) -> Result<Option<Occurrences>, String> {
    off_the_workers(None, move |navigator| {
        navigator.occurrences(&path, &text, offset)
    })
    .await
}

/// Where the name at `offset` is declared. With the root of a project whose
/// index is open the answer may lie in another file; without one it stays
/// inside the file.
#[tauri::command]
pub async fn code_declarations(
    project_root: Option<String>,
    path: String,
    text: String,
    offset: usize,
    state: tauri::State<'_, CodeIndexState>,
) -> Result<Vec<CodeLocation>, String> {
    declarations(state.project(project_root.as_deref()), path, text, offset).await
}

pub(super) async fn declarations(
    project: Option<Arc<Project>>,
    path: String,
    text: String,
    offset: usize,
) -> Result<Vec<CodeLocation>, String> {
    off_the_workers(project, move |navigator| {
        navigator.declarations(&path, &text, offset)
    })
    .await
}

/// Where the name at `offset` is used, its declaration left out. The answer
/// says when it lists only a part of the places.
#[tauri::command]
pub async fn code_usages(
    project_root: Option<String>,
    path: String,
    text: String,
    offset: usize,
    state: tauri::State<'_, CodeIndexState>,
) -> Result<Usages, String> {
    usages(state.project(project_root.as_deref()), path, text, offset).await
}

pub(super) async fn usages(
    project: Option<Arc<Project>>,
    path: String,
    text: String,
    offset: usize,
) -> Result<Usages, String> {
    off_the_workers(project, move |navigator| {
        navigator.usages(&path, &text, offset)
    })
    .await
}

/// The map of the name at `offset` for the Atlas panel: where it is declared,
/// the code files that use it and the documents that mention it. `None` when
/// the offset is not on a name or the file type is not supported.
#[tauri::command]
pub async fn code_atlas(
    project_root: Option<String>,
    path: String,
    text: String,
    offset: usize,
    state: tauri::State<'_, CodeIndexState>,
) -> Result<Option<AtlasView>, String> {
    atlas(state.project(project_root.as_deref()), path, text, offset).await
}

pub(super) async fn atlas(
    project: Option<Arc<Project>>,
    path: String,
    text: String,
    offset: usize,
) -> Result<Option<AtlasView>, String> {
    off_the_workers(project, move |navigator| {
        navigator.atlas(&path, &text, offset)
    })
    .await
}

/// Opens the index of a project and starts scanning its files in the
/// background. Progress arrives as `code-index-status` events. The index is
/// a cache, so a project whose index cannot be opened is not an error: its
/// answers stay inside the open file.
#[tauri::command]
pub async fn code_index_open(project_root: String, app: tauri::AppHandle) -> Result<(), String> {
    // SQLite waits for an index file that another instance of the app has
    // locked, so this runs off the async workers like the questions do.
    let opening = tauri::async_runtime::spawn_blocking(move || {
        let listener = app.clone();
        let opened = app
            .state::<CodeIndexState>()
            .open(&project_root, move |status| {
                let _ = listener.emit(STATUS_EVENT, status);
            });
        if let Err(error) = opened {
            eprintln!("Code index of {project_root}: {error}");
        }
    });
    opening
        .await
        .map_err(|error| format!("Code navigation aborted: {error}"))
}

#[tauri::command]
pub async fn code_index_status(
    project_root: String,
    state: tauri::State<'_, CodeIndexState>,
) -> Result<IndexStatus, String> {
    Ok(state.status(&project_root))
}

#[cfg(test)]
#[path = "commands_tests.rs"]
mod tests;
