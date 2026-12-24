use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use walkdir::WalkDir;

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub created_at: Option<i64>,
    pub newest_file_created_at: Option<i64>,
    pub modified_at: Option<i64>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct SearchMatch {
    pub path: String,
    pub line: usize,
    pub column: usize,
    pub line_text: String,
}

pub const SEARCH_MAX_RESULTS: usize = 500;
pub const SEARCH_LINE_TEXT_CAP: usize = 300;
const SEARCH_MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;
const BINARY_SNIFF_BYTES: usize = 8 * 1024;

/// Marker in the sibling temp file name an atomic write uses. Defined once so
/// the writer and the watcher filter can never disagree about what to hide.
pub const ATOMIC_WRITE_MARKER: &str = ".tmp-";

/// Distinguishes concurrent writes within this process; the pid separates processes.
static WRITE_COUNTER: AtomicU64 = AtomicU64::new(0);

/// True for the short-lived sibling file `write_file_impl` renames into place.
/// Its shape is `.{name}.tmp-{pid}-{counter}`; both trailing parts must be
/// numeric so a user's own `.notes.tmp-draft` stays visible.
pub fn is_atomic_write_temp(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    if !name.starts_with('.') {
        return false;
    }
    let Some((_, tail)) = name.rsplit_once(ATOMIC_WRITE_MARKER) else {
        return false;
    };
    match tail.split_once('-') {
        Some((pid, counter)) => {
            !pid.is_empty()
                && !counter.is_empty()
                && pid.chars().all(|c| c.is_ascii_digit())
                && counter.chars().all(|c| c.is_ascii_digit())
        }
        None => false,
    }
}

/// Generated folders: VCS internals, dependencies, caches and build output.
/// The watcher drops what is written inside them (the folder itself still
/// shows up) and the "recently created" walk does not enter them, so both
/// read one list.
const GENERATED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".next",
    ".turbo",
    "__pycache__",
    ".venv",
    "venv",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    "coverage",
    "playwright-report",
    "test-results",
    "out",
    "dist",
    "build",
    ".svelte-kit",
    ".gradle",
    ".nuxt",
    ".parcel-cache",
    ".cache",
];

/// Returns true if the path should be filtered out from file watcher events.
/// The project database passes inside `.auric`: a write to it is how the
/// frontend learns that an MCP agent changed PM data.
pub fn should_filter_watcher_path(path: &str) -> bool {
    (path.contains(crate::database::AURIC_PATH_SEGMENT)
        && !crate::database::is_project_db_path(path))
        || path.rsplit_once('/').is_some_and(|(parent, _)| {
            parent
                .split('/')
                .any(|segment| GENERATED_DIRS.contains(&segment))
        })
        || path.ends_with("/.DS_Store")
        || path.ends_with("/Thumbs.db")
        || is_atomic_write_temp(path)
}

/// Birth time in unix milliseconds. Directories are omitted so the explorer
/// only lights up files — "created just now" is a file-row signal.
pub fn file_created_at_ms(entry: &walkdir::DirEntry) -> Option<i64> {
    if entry.file_type().is_dir() {
        return None;
    }
    let created = entry.metadata().ok()?.created().ok()?;
    let duration = created.duration_since(std::time::UNIX_EPOCH).ok()?;
    Some(duration.as_millis() as i64)
}

/// Modification time in unix milliseconds. Directories are omitted for the
/// same reason as `file_created_at_ms`: this is a file-row signal.
pub fn file_modified_at_ms(entry: &walkdir::DirEntry) -> Option<i64> {
    if entry.file_type().is_dir() {
        return None;
    }
    let modified = entry.metadata().ok()?.modified().ok()?;
    let duration = modified.duration_since(std::time::UNIX_EPOCH).ok()?;
    Some(duration.as_millis() as i64)
}

pub fn skip_recent_walk_dir(entry: &walkdir::DirEntry) -> bool {
    is_generated_dir(&entry.file_name().to_string_lossy())
}

/// A folder of generated files or a checkout that copies the project, by its
/// name: nothing in it is worth dating or indexing.
pub fn is_generated_dir(name: &str) -> bool {
    name.ends_with(".auric-wt") || GENERATED_DIRS.contains(&name)
}

/// Every file under `root` with its birth time, one at a time, pruned exactly
/// like the directory walk. The visitor drops each path, so a seed keeps only
/// the directory map.
pub fn visit_file_birth_times(root: &Path, mut visit: impl FnMut(&str, i64)) {
    for entry in WalkDir::new(root)
        .min_depth(1)
        .into_iter()
        .filter_entry(|e| !skip_recent_walk_dir(e))
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
    {
        let path = entry.path().to_string_lossy();
        if should_filter_watcher_path(&path) {
            continue;
        }
        if let Some(created) = file_created_at_ms(&entry) {
            visit(&path, created);
        }
    }
}

/// Every file under `root` with its birth time. Tests compare this list with
/// the cache; production seeding uses `visit_file_birth_times` and does not
/// keep the list.
pub fn walk_files_with_birth_time(root: &Path) -> Vec<(String, i64)> {
    let mut files = Vec::new();
    visit_file_birth_times(root, |path, created| {
        files.push((path.to_string(), created));
    });
    files
}

/// Birth time of `path` in unix milliseconds, but only when it is a file.
/// Directories are excluded for the same reason as in the walk: "created just
/// now" is a signal about files.
pub fn birth_time_of_file(path: &Path) -> Option<i64> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    let created = meta.created().ok()?;
    Some(
        created
            .duration_since(std::time::UNIX_EPOCH)
            .ok()?
            .as_millis() as i64,
    )
}

/// Newest file birth time under each immediate child of `dir`, one walk.
pub fn newest_file_created_at_by_child(dir: &Path) -> HashMap<String, i64> {
    let mut newest: HashMap<String, i64> = HashMap::new();
    for entry in WalkDir::new(dir)
        .min_depth(1)
        .into_iter()
        .filter_entry(|e| !skip_recent_walk_dir(e))
        .filter_map(|e| e.ok())
    {
        if entry.depth() < 2 || !entry.file_type().is_file() {
            continue;
        }
        let path_str = entry.path().to_string_lossy();
        if should_filter_watcher_path(&path_str) {
            continue;
        }
        let Some(created) = file_created_at_ms(&entry) else {
            continue;
        };
        let Ok(rel) = entry.path().strip_prefix(dir) else {
            continue;
        };
        let Some(first) = rel.components().next() else {
            continue;
        };
        let key = first.as_os_str().to_string_lossy().into_owned();
        newest
            .entry(key)
            .and_modify(|t| {
                if created > *t {
                    *t = created;
                }
            })
            .or_insert(created);
    }
    newest
}

pub fn copy_dir_recursive(src: &Path, dest: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dest)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &dest.join(entry.file_name()))?;
        } else {
            fs::copy(entry.path(), dest.join(entry.file_name()))?;
        }
    }
    Ok(())
}

/// Folders the project file list (and the MCP station checks that must see the
/// same files, `src/mcp/stationEvidence.ts`) never walk into: VCS internals,
/// the app's own folder, dependency trees and tool caches. Build output and
/// reports (`coverage`, `dist`, `.next`) are not here on purpose, see
/// `list_all_files_impl`.
pub const FILE_LIST_PRUNED_DIRS: [&str; 15] = [
    ".git",
    "node_modules",
    "target",
    crate::database::AURIC_DIR,
    ".venv",
    "venv",
    ".pnpm-store",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".turbo",
    ".gradle",
    ".parcel-cache",
    ".cache",
];

pub fn is_file_list_pruned_dir(name: &str) -> bool {
    FILE_LIST_PRUNED_DIRS.contains(&name)
}

pub fn read_file_impl(path: &str) -> Result<String, String> {
    fs::read_to_string(path).map_err(|e| format!("Failed to read file: {}", e))
}

pub fn write_file_impl(path: &str, content: &str) -> Result<(), String> {
    write_bytes_atomically(path, content.as_bytes())
}

/// Binary twin of `write_file_impl` for payloads that arrive as base64 (workbooks).
/// The text is decoded before the target is touched, so a bad payload keeps the old file.
pub fn write_file_base64_impl(path: &str, content_base64: &str) -> Result<(), String> {
    use base64::{engine::general_purpose, Engine as _};
    let bytes = general_purpose::STANDARD
        .decode(content_base64)
        .map_err(|e| format!("Failed to decode base64 content: {}", e))?;
    write_bytes_atomically(path, &bytes)
}

fn write_bytes_atomically(path: &str, content: &[u8]) -> Result<(), String> {
    let requested = Path::new(path);
    let target = fs::canonicalize(requested).unwrap_or_else(|_| requested.to_path_buf());

    let dir = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Failed to write file: path has no parent directory".to_string())?;

    let file_name = target
        .file_name()
        .ok_or_else(|| "Failed to write file: path has no file name".to_string())?
        .to_string_lossy()
        .to_string();
    let temp_path = dir.join(format!(
        ".{}{}{}-{}",
        file_name,
        ATOMIC_WRITE_MARKER,
        std::process::id(),
        WRITE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));

    let write_result = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&temp_path)?;
        file.write_all(content)?;
        file.sync_all()?;
        drop(file);

        if let Ok(metadata) = fs::metadata(&target) {
            fs::set_permissions(&temp_path, metadata.permissions())?;
        }

        fs::rename(&temp_path, &target)
    })();

    if let Err(e) = write_result {
        let _ = fs::remove_file(&temp_path);
        return Err(format!("Failed to write file: {}", e));
    }

    Ok(())
}

pub fn read_directory_impl(path: &str) -> Result<Vec<FileEntry>, String> {
    read_directory_dated_by(path, newest_file_created_at_by_child)
}

pub fn read_directory_dated_by(
    path: &str,
    newest_by_child: impl FnOnce(&Path) -> HashMap<String, i64>,
) -> Result<Vec<FileEntry>, String> {
    let dir = Path::new(path);
    if !dir.is_dir() {
        return Err(format!("Not a directory: {}", path));
    }

    let newest_by_child = newest_by_child(dir);

    let mut entries: Vec<FileEntry> = WalkDir::new(dir)
        .min_depth(1)
        .max_depth(1)
        .sort_by_file_name()
        .into_iter()
        .filter_map(|e| e.ok())
        .map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let is_directory = entry.file_type().is_dir();
            FileEntry {
                created_at: file_created_at_ms(&entry),
                newest_file_created_at: if is_directory {
                    newest_by_child.get(&name).copied()
                } else {
                    None
                },
                modified_at: file_modified_at_ms(&entry),
                name,
                path: entry.path().to_string_lossy().to_string(),
                is_directory,
            }
        })
        .collect();

    entries.sort_by(|a, b| match (a.is_directory, b.is_directory) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    Ok(entries)
}

fn read_searchable_text(path: &Path, size_hint: Option<u64>) -> Option<String> {
    if let Some(len) = size_hint {
        if len > SEARCH_MAX_FILE_BYTES {
            return None;
        }
    }
    let mut file = fs::File::open(path).ok()?;
    let cap = size_hint
        .map(|l| (l as usize).min(SEARCH_MAX_FILE_BYTES as usize))
        .unwrap_or(BINARY_SNIFF_BYTES);
    let mut head = [0u8; BINARY_SNIFF_BYTES];
    let n = file.read(&mut head).ok()?;
    if head[..n].contains(&0u8) {
        return None;
    }
    let mut bytes = Vec::with_capacity(cap.max(n));
    bytes.extend_from_slice(&head[..n]);
    if n == BINARY_SNIFF_BYTES {
        file.read_to_end(&mut bytes).ok()?;
        if bytes.len() as u64 > SEARCH_MAX_FILE_BYTES {
            return None;
        }
    }
    String::from_utf8(bytes).ok()
}

pub fn search_in_files_impl(
    root_path: &str,
    query: &str,
    case_sensitive: bool,
    max_results: usize,
) -> Result<Vec<SearchMatch>, String> {
    let root = Path::new(root_path);
    if !root.is_dir() {
        return Err("Invalid root path".to_string());
    }
    if query.is_empty() {
        return Ok(Vec::new());
    }

    let lower_needle = if case_sensitive {
        String::new()
    } else {
        query.to_lowercase()
    };
    let needle: &str = if case_sensitive { query } else { &lower_needle };

    let mut results = Vec::new();
    'walk: for entry in WalkDir::new(root)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 || !e.file_type().is_dir() {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            !is_file_list_pruned_dir(&name) && !GENERATED_DIRS.contains(&name.as_ref())
        })
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
    {
        let path = entry.path();
        let size_hint = entry.metadata().ok().map(|m| m.len());
        let Some(content) = read_searchable_text(path, size_hint) else {
            continue;
        };

        let mut cached_path: Option<String> = None;
        for (idx, line) in content.lines().enumerate() {
            let lower;
            let haystack: &str = if case_sensitive {
                line
            } else {
                lower = line.to_lowercase();
                &lower
            };
            if let Some(byte_col) = haystack.find(needle) {
                let column = haystack[..byte_col].chars().count() + 1;
                let line_text: String = line.chars().take(SEARCH_LINE_TEXT_CAP).collect();
                let path_str = cached_path
                    .get_or_insert_with(|| path.to_string_lossy().to_string())
                    .clone();
                results.push(SearchMatch {
                    path: path_str,
                    line: idx + 1,
                    column,
                    line_text,
                });
                if results.len() >= max_results {
                    break 'walk;
                }
            }
        }
    }

    Ok(results)
}

pub fn ensure_scratch_dir(base: std::path::PathBuf) -> Result<std::path::PathBuf, String> {
    let dir = base.join("scratches");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}
