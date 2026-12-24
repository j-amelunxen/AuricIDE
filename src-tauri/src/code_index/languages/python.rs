//! Python: its entry in the list and its module lookup.

use super::import_resolver::{is_file_as_written, ImportResolver};
use super::{LanguageSpec, QuerySources};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub(super) const fn spec() -> LanguageSpec {
    LanguageSpec::new(
        "python",
        &["py", "pyi"],
        || tree_sitter_python::LANGUAGE.into(),
        QuerySources {
            declarations: include_str!("../queries/python/declarations.scm"),
            imports: include_str!("../queries/python/imports.scm"),
        },
        |root| Box::new(PythonResolver::new(root)),
    )
    .reading_names_as_modules(module_of_name)
}

fn module_of_name(source: &str, name: &str) -> String {
    // `from . import settings` names the module `.settings`.
    let dot = if source.ends_with('.') { "" } else { "." };
    format!("{source}{dot}{name}")
}

/// The module lookup of Python inside a project. A dotted path counts from
/// a folder that is no package itself: the one the outermost package of the
/// importing file lies in, each folder above that one up to the project
/// root, and then the folders next to them that hold packages, such as a
/// source folder beside the tests. A path with leading dots counts from the
/// package of the importing file. Installed packages lead nowhere.
pub struct PythonResolver {
    project_root: PathBuf,
    /// The folders directly below a folder that modules can be looked up
    /// from, once the folder was read.
    roots_below: Mutex<HashMap<PathBuf, Arc<Vec<PathBuf>>>>,
}

/// A module is a file, or a folder with one of the `__init__` files.
const MODULE_FILES: [&str; 2] = ["py", "pyi"];
const PACKAGE_FILE: &str = "__init__";

fn is_package(folder: &Path) -> bool {
    let files = MODULE_FILES
        .iter()
        .map(|extension| folder.join(PACKAGE_FILE).with_extension(extension));
    files.into_iter().any(|file| file.is_file())
}

fn is_module_file(path: &Path) -> bool {
    let extension = path.extension().and_then(|extension| extension.to_str());
    extension.is_some_and(|extension| MODULE_FILES.contains(&extension))
}

fn entries(folder: &Path) -> impl Iterator<Item = PathBuf> {
    let entries = std::fs::read_dir(folder).into_iter().flatten().flatten();
    entries.map(|entry| entry.path())
}

impl PythonResolver {
    pub fn new(project_root: &Path) -> Self {
        Self {
            project_root: project_root.to_path_buf(),
            roots_below: Mutex::new(HashMap::new()),
        }
    }

    /// The file of the module `parts` name below `base`. Without parts it is
    /// the package `base` itself.
    fn module_at(&self, base: &Path, parts: &[&str]) -> Option<PathBuf> {
        let path = parts
            .iter()
            .fold(base.to_path_buf(), |path, part| path.join(part));
        let as_file = MODULE_FILES
            .iter()
            .filter(|_| !parts.is_empty())
            .map(|extension| path.with_extension(extension));
        let as_package = MODULE_FILES
            .iter()
            .map(|extension| path.join(PACKAGE_FILE).with_extension(extension));
        as_file
            .chain(as_package)
            .find(|file| is_file_as_written(file))
    }

    /// The folders directly below `folder` that are no packages and hold a
    /// module or a package: where the code of a project lies when it is not
    /// at its top. Hidden folders are left out.
    fn roots_below(&self, folder: &Path) -> Arc<Vec<PathBuf>> {
        if let Some(known) = self.roots_below.lock().unwrap().get(folder) {
            return known.clone();
        }
        let hidden = |path: &PathBuf| {
            let name = path.file_name().and_then(|name| name.to_str());
            name.is_none_or(|name| name.starts_with('.'))
        };
        let holds_modules = |folder: &PathBuf| {
            entries(folder).any(|inside| is_module_file(&inside) || is_package(&inside))
        };
        let mut roots: Vec<PathBuf> = entries(folder)
            .filter(|below| below.is_dir() && !hidden(below) && !is_package(below))
            .filter(holds_modules)
            .collect();
        roots.sort();
        let roots = Arc::new(roots);
        let mut known = self.roots_below.lock().unwrap();
        known.insert(folder.to_path_buf(), roots.clone());
        roots
    }

    fn file_for(&self, from_file: &Path, source: &str) -> Option<PathBuf> {
        let dots = source.len() - source.trim_start_matches('.').len();
        let parts: Vec<&str> = source[dots..]
            .split('.')
            .filter(|part| !part.is_empty())
            .collect();
        let is_name = |part: &&str| part.chars().all(|c| c.is_alphanumeric() || c == '_');
        if !parts.iter().all(is_name) || (dots == 0 && parts.is_empty()) {
            return None;
        }
        if dots == 0 {
            let above: Vec<&Path> = from_file
                .ancestors()
                .skip(1)
                .take_while(|folder| folder.starts_with(&self.project_root))
                .collect();
            let is_root = |folder: &&&Path| **folder == self.project_root || !is_package(folder);
            let mut beside_packages = above.iter().filter(is_root);
            return beside_packages
                .find_map(|root| self.module_at(root, &parts))
                .or_else(|| {
                    let next_to = above.iter().map(|folder| self.roots_below(folder));
                    let mut roots = next_to.flat_map(|roots| roots.to_vec());
                    roots.find_map(|root| self.module_at(&root, &parts))
                });
        }
        // One dot is the package of the file, each further dot one above it.
        let package = from_file.ancestors().nth(dots)?;
        package
            .starts_with(&self.project_root)
            .then(|| self.module_at(package, &parts))
            .flatten()
    }
}

impl ImportResolver for PythonResolver {
    fn resolve(&self, from_file: &Path, source: &str) -> Vec<PathBuf> {
        self.file_for(from_file, source).into_iter().collect()
    }

    /// A new or removed module can change which folders hold code, so what
    /// was read of the folders is forgotten. No import leads elsewhere
    /// because of it that would not be looked up again anyway.
    fn file_changed(&self, changed: &Path) -> bool {
        if is_module_file(changed) {
            self.roots_below.lock().unwrap().clear();
        }
        false
    }
}

#[cfg(test)]
#[path = "python_tests.rs"]
mod tests;
