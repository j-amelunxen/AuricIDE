//! Which files of a project the index reads: those of a known language that
//! are not too large and lie outside the folders that hold nobody's source
//! code.

use super::languages::LanguageSpec;
use super::symbol_index::Stamp;
use crate::commands::fs_utils::{is_file_list_pruned_dir, is_generated_dir};
use std::path::Path;
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

/// A source file larger than this is a bundle or generated code. Parsing it
/// would take long and fill the index with names nobody wrote.
const MAX_SOURCE_BYTES: u64 = 1024 * 1024;

/// A source file as a directory walk finds it.
pub(super) struct SourceFile {
    pub(super) path: String,
    pub(super) spec: &'static LanguageSpec,
    pub(super) stamp: Stamp,
}

/// Folders whose files are nobody's source code: what the project file list
/// leaves out, and build output. The file watcher does not report changes in
/// build output, so an index of it could not be kept current either.
pub(super) fn is_skipped_dir(name: &str) -> bool {
    is_file_list_pruned_dir(name) || is_generated_dir(name)
}

/// Whether a path lies in a folder the index leaves out, or outside the
/// project at `root`.
pub(super) fn is_skipped_path(root: &Path, path: &str) -> bool {
    let Ok(inside) = Path::new(path).strip_prefix(root) else {
        return true;
    };
    inside
        .parent()
        .into_iter()
        .flat_map(Path::components)
        .any(|part| is_skipped_dir(&part.as_os_str().to_string_lossy()))
}

/// The file at `path` as the index takes it. `None` for a file type no
/// language covers, for what is not a file, and for a file that is too large.
pub(super) fn source_file(path: &str, metadata: &std::fs::Metadata) -> Option<SourceFile> {
    let spec = LanguageSpec::for_path(path)?;
    let size = metadata.len();
    if !metadata.is_file() || size > MAX_SOURCE_BYTES {
        return None;
    }
    let modified = metadata.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    Some(SourceFile {
        path: path.to_string(),
        spec,
        stamp: Stamp {
            modified_ms: modified.as_millis() as i64,
            size,
        },
    })
}

/// The source files at or below a path the file watcher reported: the file
/// itself, or what a walk finds in a folder. Nothing gets in this way that a
/// scan of the project would not find. A link is not followed, wherever in
/// the path it stands, and a name counts only in the letter case the disk has
/// it in: a disk that does not tell `Sum.ts` from `sum.ts` answers to both.
///
/// `root` is the project as it was opened and `real_root` the same folder
/// with every link followed.
pub(super) fn source_files_at(root: &Path, real_root: &Path, path: &str) -> Vec<SourceFile> {
    let Ok(inside) = Path::new(path).strip_prefix(root) else {
        return Vec::new();
    };
    // A file a walk would find has no link on its way, so its real path is
    // the same path below the real root.
    let as_walked = std::fs::canonicalize(path).is_ok_and(|real| real == real_root.join(inside));
    let Some(found) = std::fs::symlink_metadata(path).ok().filter(|_| as_walked) else {
        return Vec::new();
    };
    if !found.is_dir() {
        return source_file(path, &found).into_iter().collect();
    }
    let name = Path::new(path).file_name().unwrap_or_default();
    if is_skipped_dir(&name.to_string_lossy()) {
        return Vec::new();
    }
    source_files(Path::new(path))
}

/// The files of the supported languages under `root`, without the folders
/// the index leaves out.
pub(super) fn source_files(root: &Path) -> Vec<SourceFile> {
    WalkDir::new(root)
        .into_iter()
        .filter_entry(|entry| {
            entry.depth() == 0 || !is_skipped_dir(&entry.file_name().to_string_lossy())
        })
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file())
        .filter_map(|entry| {
            let path = entry.path().to_string_lossy();
            source_file(&path, &entry.metadata().ok()?)
        })
        .collect()
}
