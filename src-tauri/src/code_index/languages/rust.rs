//! Rust: its entry in the list and its module lookup.

use super::import_resolver::{is_file_as_written, normalize, ImportResolver};
use super::{LanguageSpec, QuerySources};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub(super) const fn spec() -> LanguageSpec {
    LanguageSpec::new(
        "rust",
        &["rs"],
        || tree_sitter_rust::LANGUAGE.into(),
        QuerySources {
            declarations: include_str!("../queries/rust/declarations.scm"),
            imports: include_str!("../queries/rust/imports.scm"),
        },
        |root| Box::new(RustResolver::new(root)),
    )
    .reading_names_as_modules(module_of_name)
}

fn module_of_name(source: &str, name: &str) -> String {
    format!("{source}::{name}")
}

/// The module lookup of Rust inside a crate of the project. A path is
/// followed through the module tree: `crate` is `src/lib.rs` or `src/main.rs`
/// next to the nearest `Cargo.toml`, a module `name` of a file is `name.rs`
/// or `name/mod.rs` in the folder of its children, and a `#[path]` attribute
/// names a file of its own. A path leads to a file only when all of it names
/// modules; other crates lead nowhere.
///
/// A crate may have a library and a program, each the root of modules of its
/// own in the same folder. Which of the two declares a module is not looked
/// up: a path is tried from both, and the first that names a file counts.
///
/// A source may say which inline module it stands in: `checks/super::helper`
/// is `super::helper` written inside `mod checks { … }`.
pub struct RustResolver {
    project_root: PathBuf,
    /// The modules that files of a folder name with a `#[path]` attribute,
    /// once the folder was read.
    named_by_path: Mutex<HashMap<PathBuf, Arc<Vec<NamedModule>>>>,
}

/// `#[path = "file.rs"] mod name;` in `owner`.
struct NamedModule {
    owner: PathBuf,
    name: String,
    file: PathBuf,
}

const MANIFEST: &str = "Cargo.toml";
const CRATE_ROOTS: [&str; 2] = ["src/lib.rs", "src/main.rs"];
/// Beside a manifest, every file directly in one of these folders is the
/// root of a program, a test, an example or a benchmark.
const ROOT_FOLDERS: [&str; 4] = ["src/bin", "tests", "examples", "benches"];
const PATH_ATTRIBUTE: &str = "#[path";
const INLINE_SEPARATOR: char = '/';

impl RustResolver {
    pub fn new(project_root: &Path) -> Self {
        Self {
            project_root: project_root.to_path_buf(),
            named_by_path: Mutex::new(HashMap::new()),
        }
    }

    /// The folder of the crate a file belongs to: the nearest one at or above
    /// it that has a manifest, inside the project.
    fn crate_folder<'a>(&self, file: &'a Path) -> Option<&'a Path> {
        let mut inside = file
            .ancestors()
            .skip(1)
            .take_while(|ancestor| ancestor.starts_with(&self.project_root));
        inside.find(|ancestor| ancestor.join(MANIFEST).is_file())
    }

    /// The files `crate` can mean for a file: the library and the program of
    /// the nearest crate, whichever are there.
    fn crate_roots(&self, file: &Path) -> Vec<PathBuf> {
        let Some(folder) = self.crate_folder(file) else {
            return Vec::new();
        };
        let roots = CRATE_ROOTS.iter().map(|root| folder.join(root));
        roots.filter(|root| root.is_file()).collect()
    }

    /// Whether a file is a root module of its crate. The files of its
    /// modules lie in its own folder.
    fn is_crate_root(&self, file: &Path) -> bool {
        let Some(folder) = self.crate_folder(file) else {
            return false;
        };
        let beside = |root_folder: &&str| file.parent() == Some(&folder.join(root_folder));
        CRATE_ROOTS.iter().any(|root| folder.join(root) == file) || ROOT_FOLDERS.iter().any(beside)
    }

    /// The modules the files of `directory` name with a path attribute.
    fn named_in(&self, directory: &Path) -> Arc<Vec<NamedModule>> {
        if let Some(known) = self.named_by_path.lock().unwrap().get(directory) {
            return known.clone();
        }
        let entries = std::fs::read_dir(directory).into_iter().flatten().flatten();
        let files = entries
            .map(|entry| entry.path())
            .filter(|path| path.extension().is_some_and(|extension| extension == "rs"));
        let named: Vec<NamedModule> = files
            .filter_map(|owner| Some((std::fs::read_to_string(&owner).ok()?, owner)))
            .flat_map(|(text, owner)| named_modules(&text, &owner))
            .collect();
        let named = Arc::new(named);
        let mut known = self.named_by_path.lock().unwrap();
        known.insert(directory.to_path_buf(), named.clone());
        named
    }

    /// The folder the files of a module's children lie in.
    fn children_folder(&self, module: &Path) -> Option<PathBuf> {
        let folder = module.parent()?;
        let owns_its_folder =
            module.file_name().is_some_and(|name| name == "mod.rs") || self.is_crate_root(module);
        Some(if owns_its_folder {
            folder.to_path_buf()
        } else {
            folder.join(module.file_stem()?)
        })
    }

    /// The file of the module `name` declared in `module`.
    fn child(&self, module: &Path, name: &str) -> Option<PathBuf> {
        let folder = self.children_folder(module)?;
        let usual = [
            folder.join(name).with_extension("rs"),
            folder.join(name).join("mod.rs"),
        ];
        let usual = usual.into_iter().find(|file| is_file_as_written(file));
        usual.or_else(|| {
            let named = self.named_in(module.parent()?);
            let mut named = named.iter();
            let found = named.find(|named| named.owner == module && named.name == name)?;
            found.file.is_file().then(|| found.file.clone())
        })
    }

    /// The files of the modules that may declare the module `file` is. More
    /// than one where a library and a program share a folder.
    fn parents(&self, file: &Path) -> Vec<PathBuf> {
        let Some(folder) = file.parent() else {
            return Vec::new();
        };
        let named = self.named_in(folder);
        if let Some(named) = named.iter().find(|named| named.file == file) {
            return vec![named.owner.clone()];
        }
        if self.crate_folder(file).is_none() || self.is_crate_root(file) {
            return Vec::new();
        }
        // The module that has this file among its children owns the folder
        // the file lies in, or the one above it for a `mod.rs`.
        let is_mod_file = file.file_name().is_some_and(|name| name == "mod.rs");
        let owned = if is_mod_file {
            folder.parent()
        } else {
            Some(folder)
        };
        let Some(owned) = owned else {
            return Vec::new();
        };
        let mut owners = vec![owned.join("mod.rs")];
        let roots = self.crate_roots(file).into_iter();
        owners.extend(roots.filter(|root| root.parent() == Some(owned)));
        owners.push(owned.with_extension("rs"));
        owners.retain(|owner| owner.is_file() && owner != file);
        owners
    }

    fn file_for(&self, from_file: &Path, source: &str) -> Option<PathBuf> {
        let (inline, path) = match source.rfind(INLINE_SEPARATOR) {
            Some(end) => (&source[..end], &source[end + 1..]),
            None => ("", source),
        };
        // How many inline modules deep the path is written.
        let depth = inline
            .split(INLINE_SEPARATOR)
            .filter(|name| !name.is_empty())
            .count();
        let mut parts = path.split("::").peekable();
        // The modules the path may count from.
        let starts: Vec<PathBuf> = match parts.peek().copied()? {
            "crate" => {
                parts.next();
                self.crate_roots(from_file)
            }
            "self" | "super" => {
                parts.next_if_eq(&"self");
                let mut above = 0usize;
                while parts.next_if_eq(&"super").is_some() {
                    above += 1;
                }
                // Not far enough up to leave the inline modules: what the
                // path means is inside the file, and no file of its own.
                let files_above = above.checked_sub(depth)?;
                let start = vec![from_file.to_path_buf()];
                (0..files_above).fold(start, |modules, _| {
                    let parents = modules.iter().flat_map(|module| self.parents(module));
                    parents.collect()
                })
            }
            // A module of the file itself. Anything else that can stand
            // here is another crate or a name the file imports.
            _ if depth == 0 => vec![from_file.to_path_buf()],
            _ => return None,
        };
        let names: Vec<&str> = parts.collect();
        starts.into_iter().find_map(|start| {
            let mut names = names.iter();
            names.try_fold(start, |module, name| self.child(&module, name))
        })
    }
}

/// The `#[path = "…"] mod name;` declarations in the text of `owner`.
fn named_modules(text: &str, owner: &Path) -> Vec<NamedModule> {
    let Some(folder) = owner.parent() else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for (start, _) in text.match_indices(PATH_ATTRIBUTE) {
        let rest = &text[start..];
        let quoted = rest.split('"').nth(1);
        // The name follows behind the attributes, before the item ends.
        let declared = rest.split([';', '{']).next().unwrap_or_default();
        let name = declared
            .rsplit("mod ")
            .next()
            .filter(|_| declared.contains("mod "));
        if let Some((file, name)) = quoted.zip(name) {
            found.push(NamedModule {
                owner: owner.to_path_buf(),
                name: name.trim().to_string(),
                // Spelled like the paths a directory walk gives, so the file
                // is the one the index knows.
                file: normalize(&folder.join(file)),
            });
        }
    }
    found
}

impl ImportResolver for RustResolver {
    fn resolve(&self, from_file: &Path, source: &str) -> Vec<PathBuf> {
        self.file_for(from_file, source).into_iter().collect()
    }

    /// A changed Rust file may name its modules differently, so what was
    /// read of its folder is forgotten. Only a manifest moves a whole crate.
    fn file_changed(&self, changed: &Path) -> bool {
        let is_manifest = changed.file_name().is_some_and(|name| name == MANIFEST);
        let mut known = self.named_by_path.lock().unwrap();
        if is_manifest {
            known.clear();
        } else if let Some(folder) = changed.parent() {
            known.remove(folder);
        }
        is_manifest
    }
}

#[cfg(test)]
#[path = "rust_tests.rs"]
mod tests;
