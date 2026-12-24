//! Go: its entry in the list and its package lookup.

use super::import_resolver::ImportResolver;
use super::{LanguageSpec, QuerySources};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub(super) const fn spec() -> LanguageSpec {
    LanguageSpec::new(
        "go",
        &["go"],
        || tree_sitter_go::LANGUAGE.into(),
        QuerySources {
            declarations: include_str!("../queries/go/declarations.scm"),
            imports: include_str!("../queries/go/imports.scm"),
        },
        |root| Box::new(GoResolver::new(root)),
    )
}

/// The package lookup of Go inside a project: an import path that starts
/// with the module path of the nearest `go.mod` is the folder below that
/// file, and a package is every Go file of its folder. The standard library
/// and the packages of other modules lead nowhere.
pub struct GoResolver {
    project_root: PathBuf,
    /// The module a directory belongs to, once it was looked up.
    modules: Mutex<HashMap<PathBuf, Option<Module>>>,
}

#[derive(Clone)]
struct Module {
    directory: PathBuf,
    /// As the `module` line of `go.mod` states it.
    path: String,
}

const MODULE_FILE: &str = "go.mod";
const TEST_SUFFIX: &str = "_test.go";

impl GoResolver {
    pub fn new(project_root: &Path) -> Self {
        Self {
            project_root: project_root.to_path_buf(),
            modules: Mutex::new(HashMap::new()),
        }
    }

    /// The module of the nearest directory at or above `directory` that has a
    /// `go.mod`, inside the project.
    fn module_of(&self, directory: &Path) -> Option<Module> {
        if let Some(known) = self.modules.lock().unwrap().get(directory) {
            return known.clone();
        }
        let found = directory
            .ancestors()
            .take_while(|ancestor| ancestor.starts_with(&self.project_root))
            .find_map(|ancestor| {
                let text = std::fs::read_to_string(ancestor.join(MODULE_FILE)).ok()?;
                let stated = text
                    .lines()
                    .find_map(|line| line.trim().strip_prefix("module "))?;
                // A comment may follow the path on its line.
                let path = stated.split("//").next().unwrap_or_default();
                Some(Module {
                    directory: ancestor.to_path_buf(),
                    path: path.trim().trim_matches('"').to_string(),
                })
            });
        let mut modules = self.modules.lock().unwrap();
        modules.insert(directory.to_path_buf(), found.clone());
        found
    }
}

/// The Go files of a folder in the order of their names.
fn go_files(directory: &Path) -> Vec<PathBuf> {
    let entries = std::fs::read_dir(directory).into_iter().flatten().flatten();
    let mut files: Vec<PathBuf> = entries
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension().is_some_and(|extension| extension == "go") && path.is_file()
        })
        .collect();
    files.sort();
    files
}

impl ImportResolver for GoResolver {
    fn resolve(&self, from_file: &Path, source: &str) -> Vec<PathBuf> {
        let module = from_file
            .parent()
            .and_then(|directory| self.module_of(directory));
        let Some(module) = module else {
            return Vec::new();
        };
        let Some(below) = source.strip_prefix(&module.path) else {
            return Vec::new();
        };
        if !below.is_empty() && !below.starts_with('/') {
            return Vec::new();
        }
        // What a test file declares is not part of what others import.
        let is_test = |path: &PathBuf| path.to_string_lossy().ends_with(TEST_SUFFIX);
        let mut files = go_files(&module.directory.join(below.trim_start_matches('/')));
        files.retain(|path| !is_test(path));
        files
    }

    fn shares_names_with(&self, file: &Path) -> Vec<PathBuf> {
        let mut files = file.parent().map(go_files).unwrap_or_default();
        files.retain(|other| other != file);
        files
    }

    fn file_changed(&self, changed: &Path) -> bool {
        let is_module_file = changed.file_name().is_some_and(|name| name == MODULE_FILE);
        if is_module_file {
            self.modules.lock().unwrap().clear();
        }
        is_module_file
    }
}

#[cfg(test)]
#[path = "go_tests.rs"]
mod tests;
