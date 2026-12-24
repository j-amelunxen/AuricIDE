//! One open project: its root, the resolver of each language, and the
//! connection its questions read the index with.

use super::languages::{ImportResolver, LanguageSpec};
use super::symbol_index::SymbolIndex;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

/// One open project as the navigation sees it: where it lies, how its
/// languages look modules up, and its index to read from.
///
/// It also says what belongs to the project. Whatever names a file, an
/// import, a row of the index or a link, the file is one of the project only
/// when it lies below the project's real root.
pub struct Project {
    /// As the project was opened. The paths in the index and in every answer
    /// start with it.
    root: PathBuf,
    /// The same folder with every link followed and in the letter case the
    /// disk has it in. The file watcher reports paths below this one.
    real_root: PathBuf,
    /// By language name.
    resolvers: HashMap<&'static str, Box<dyn ImportResolver>>,
    index: Mutex<SymbolIndex>,
}

impl Project {
    pub fn new(root: &Path, index: SymbolIndex) -> Self {
        let resolvers = LanguageSpec::all()
            .iter()
            .map(|spec| (spec.name, spec.resolver(root)))
            .collect();
        Self {
            root: root.to_path_buf(),
            real_root: std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf()),
            resolvers,
            index: Mutex::new(index),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn real_root(&self) -> &Path {
        &self.real_root
    }

    pub fn index(&self) -> MutexGuard<'_, SymbolIndex> {
        self.index.lock().unwrap()
    }

    /// Whether `path` is a file of this project: it is spelled below the
    /// root the project was opened with, and it lies below the real root
    /// once every link in it is followed. A path that only looks like one of
    /// the project, because a link or `..` leads out of it, is not.
    pub fn holds(&self, path: &Path) -> bool {
        path.starts_with(&self.root)
            && real(path).is_some_and(|real| real.starts_with(&self.real_root))
    }

    /// A path the file watcher reported, spelled the way the project was
    /// opened. The watcher reports real paths, and the project may have been
    /// opened through a link or in another letter case. `None` for a path
    /// outside the project.
    pub fn spelling_of(&self, reported: &str) -> Option<String> {
        let reported = Path::new(reported);
        if reported.starts_with(&self.root) {
            return Some(reported.to_string_lossy().into_owned());
        }
        let inside = reported.strip_prefix(&self.real_root).ok()?;
        Some(self.root.join(inside).to_string_lossy().into_owned())
    }

    /// The project files an import in `from_file` leads to. Empty when it
    /// leads out of the project or nowhere.
    pub fn resolve(&self, spec: &LanguageSpec, from_file: &str, source: &str) -> Vec<String> {
        let resolver = self.resolvers.get(spec.name);
        let found = resolver.map(|resolver| resolver.resolve(Path::new(from_file), source));
        self.own(found.unwrap_or_default())
    }

    /// The other files that know the top-level names of `file` without
    /// importing them.
    pub fn shares_names_with(&self, file: &str) -> Vec<String> {
        let spec = LanguageSpec::for_path(file);
        let resolver = spec.and_then(|spec| self.resolvers.get(spec.name));
        let found = resolver.map(|resolver| resolver.shares_names_with(Path::new(file)));
        self.own(found.unwrap_or_default())
    }

    /// What a resolver answered, without the files that are not the
    /// project's. A resolver follows what the source text says, and that can
    /// name any file on the disk.
    fn own(&self, files: Vec<PathBuf>) -> Vec<String> {
        let text = |file: PathBuf| file.to_string_lossy().into_owned();
        let own = files.into_iter().filter(|file| self.holds(file));
        own.map(text).collect()
    }

    /// Tells every resolver about a changed file. Answers whether the links
    /// of the project must be resolved again.
    pub fn file_changed(&self, changed: &str) -> bool {
        let mut any = false;
        for resolver in self.resolvers.values() {
            any |= resolver.file_changed(Path::new(changed));
        }
        any
    }
}

/// Where a path really lies. A file that is not there yet lies where its
/// folder lies.
fn real(path: &Path) -> Option<PathBuf> {
    if let Ok(real) = std::fs::canonicalize(path) {
        return Some(real);
    }
    Some(real(path.parent()?)?.join(path.file_name()?))
}
