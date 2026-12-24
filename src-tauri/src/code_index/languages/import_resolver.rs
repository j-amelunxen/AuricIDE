//! What a language answers about a project: where an import leads, and
//! which files know each other's names without one. Two helpers the
//! resolvers share stand beside the trait.

use std::path::{Component, Path, PathBuf};

/// What a query file cannot say about a language, because the answer lies in
/// the project and not in the text of one file: which project file an import
/// means, and which files know each other's names without an import. One
/// resolver serves the languages that look their modules up the same way.
pub trait ImportResolver: Send + Sync {
    /// The project files that `source` means when it stands in `from_file`:
    /// one file in most languages, every file of a folder where a folder is
    /// what gets imported. Empty when it names an installed library or a file
    /// that is not there: neither is an error.
    fn resolve(&self, from_file: &Path, source: &str) -> Vec<PathBuf>;

    /// The other files whose top-level names are known in `file` without an
    /// import: the rest of a Go package. Empty where every file stands alone.
    fn shares_names_with(&self, file: &Path) -> Vec<PathBuf> {
        let _ = file;
        Vec::new()
    }

    /// Told about every changed file, so the resolver can forget what it
    /// read of it. Answers whether the links of the project must be resolved
    /// again: `true` when `changed` is a configuration that says where
    /// imports lead.
    fn file_changed(&self, changed: &Path) -> bool {
        let _ = changed;
        false
    }
}

/// Whether a file is there under exactly this name. A file system that does
/// not tell `Circle.py` from `circle.py` would say yes to both, and a module
/// and a class are often told apart by their case only.
pub(super) fn is_file_as_written(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    let stored = std::fs::canonicalize(path).ok();
    let stored = stored.as_deref().and_then(Path::file_name);
    let (Some(stored), Some(written)) = (stored, path.file_name()) else {
        return true;
    };
    stored == written || !stored.eq_ignore_ascii_case(written)
}

/// Takes `.` and `..` out of a path without asking the file system, so the
/// result is spelled like the paths a directory walk gives.
pub(super) fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}
