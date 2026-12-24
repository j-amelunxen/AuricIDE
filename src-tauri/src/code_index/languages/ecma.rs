//! TypeScript and JavaScript: four entries that share their queries, and
//! the one module lookup of all of them.

use super::import_resolver::{normalize, ImportResolver};
use super::{LanguageSpec, QuerySources};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

// JavaScript and TypeScript share most of their syntax, so their queries are
// put together from parts: `ecma` holds what every grammar here has, `jsx` the
// tag rules, and the language's own file what only its grammar knows.
const JAVASCRIPT_DECLARATIONS: &str = concat!(
    include_str!("../queries/ecma/declarations.scm"),
    include_str!("../queries/javascript/declarations.scm"),
    include_str!("../queries/jsx/declarations.scm"),
);
const TYPESCRIPT_DECLARATIONS: &str = concat!(
    include_str!("../queries/ecma/declarations.scm"),
    include_str!("../queries/typescript/declarations.scm"),
);
const TSX_DECLARATIONS: &str = concat!(
    include_str!("../queries/ecma/declarations.scm"),
    include_str!("../queries/typescript/declarations.scm"),
    include_str!("../queries/jsx/declarations.scm"),
);
const JAVASCRIPT_IMPORTS: &str = concat!(
    include_str!("../queries/ecma/imports.scm"),
    include_str!("../queries/javascript/imports.scm"),
);
const TYPESCRIPT_IMPORTS: &str = concat!(
    include_str!("../queries/ecma/imports.scm"),
    include_str!("../queries/typescript/imports.scm"),
);

/// A TypeScript file imports from a JavaScript file and the other way round.
const FAMILY: &str = "ecma";

pub(super) const fn typescript() -> LanguageSpec {
    LanguageSpec::new(
        "typescript",
        &["ts", "mts", "cts"],
        || tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
        QuerySources {
            declarations: TYPESCRIPT_DECLARATIONS,
            imports: TYPESCRIPT_IMPORTS,
        },
        resolver,
    )
    .in_family(FAMILY)
}

pub(super) const fn tsx() -> LanguageSpec {
    LanguageSpec::new(
        "tsx",
        &["tsx"],
        || tree_sitter_typescript::LANGUAGE_TSX.into(),
        QuerySources {
            declarations: TSX_DECLARATIONS,
            imports: TYPESCRIPT_IMPORTS,
        },
        resolver,
    )
    .in_family(FAMILY)
}

pub(super) const fn javascript() -> LanguageSpec {
    LanguageSpec::new(
        "javascript",
        &["js", "mjs", "cjs"],
        || tree_sitter_javascript::LANGUAGE.into(),
        QuerySources {
            declarations: JAVASCRIPT_DECLARATIONS,
            imports: JAVASCRIPT_IMPORTS,
        },
        resolver,
    )
    .in_family(FAMILY)
}

/// The JavaScript grammar reads JSX as well, so a `.js` file with tags in it
/// works too. `jsx` is listed on its own because it is a language of its own
/// to the people who write it.
pub(super) const fn jsx() -> LanguageSpec {
    LanguageSpec::new(
        "jsx",
        &["jsx"],
        || tree_sitter_javascript::LANGUAGE.into(),
        QuerySources {
            declarations: JAVASCRIPT_DECLARATIONS,
            imports: JAVASCRIPT_IMPORTS,
        },
        resolver,
    )
    .in_family(FAMILY)
}

fn resolver(project_root: &Path) -> Box<dyn ImportResolver> {
    Box::new(EcmaResolver::new(project_root))
}

/// The module lookup of TypeScript and JavaScript: relative paths with the
/// usual extensions and `index` files, and the `baseUrl` and `paths` of the
/// nearest `tsconfig.json` or `jsconfig.json`.
pub struct EcmaResolver {
    project_root: PathBuf,
    /// The configuration that applies in a directory, once it was looked up.
    configs: Mutex<HashMap<PathBuf, Option<Arc<ModuleConfig>>>>,
}

/// Tried in this order behind a path without an extension.
const EXTENSIONS: [&str; 9] = ["ts", "tsx", "d.ts", "mts", "cts", "js", "jsx", "mjs", "cjs"];
const CONFIG_FILES: [&str; 2] = ["tsconfig.json", "jsconfig.json"];

impl EcmaResolver {
    pub fn new(project_root: &Path) -> Self {
        Self {
            project_root: project_root.to_path_buf(),
            configs: Mutex::new(HashMap::new()),
        }
    }

    /// The configuration of the nearest directory at or above `directory`
    /// that has one, inside the project.
    fn config_for(&self, directory: &Path) -> Option<Arc<ModuleConfig>> {
        if let Some(known) = self.configs.lock().unwrap().get(directory) {
            return known.clone();
        }
        let own = CONFIG_FILES
            .iter()
            .map(|name| directory.join(name))
            .find(|path| path.is_file());
        let config = match own {
            Some(path) => ModuleConfig::load(&path, &mut HashSet::new()).map(Arc::new),
            None if directory == self.project_root.as_path() => None,
            None => directory
                .parent()
                .filter(|parent| parent.starts_with(&self.project_root))
                .and_then(|parent| self.config_for(parent)),
        };
        self.configs
            .lock()
            .unwrap()
            .insert(directory.to_path_buf(), config.clone());
        config
    }

    /// The file a path without or with an extension means, if the project has it.
    fn file_at(&self, path: &Path) -> Option<PathBuf> {
        let base = normalize(path);
        let in_library = base
            .components()
            .any(|part| part.as_os_str() == "node_modules");
        if in_library || !base.starts_with(&self.project_root) {
            return None;
        }
        candidates(&base).into_iter().find(|path| path.is_file())
    }
}

impl EcmaResolver {
    /// The one file `source` means. A TypeScript or JavaScript import never
    /// means more than one.
    pub fn file_for(&self, from_file: &Path, source: &str) -> Option<PathBuf> {
        let directory = from_file.parent()?;
        if source == "." || source == ".." || source.starts_with("./") || source.starts_with("../")
        {
            return self.file_at(&directory.join(source));
        }
        if source.starts_with('/') {
            return None;
        }
        let config = self.config_for(directory)?;
        config
            .alias_targets(source)
            .iter()
            .find_map(|target| self.file_at(Path::new(target)))
            .or_else(|| {
                let base_url = config.base_url.as_ref()?;
                self.file_at(&base_url.join(source))
            })
    }
}

impl ImportResolver for EcmaResolver {
    fn resolve(&self, from_file: &Path, source: &str) -> Vec<PathBuf> {
        self.file_for(from_file, source).into_iter().collect()
    }

    fn file_changed(&self, changed: &Path) -> bool {
        let is_config = changed
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| {
                name.ends_with(".json")
                    && (name.starts_with("tsconfig") || name.starts_with("jsconfig"))
            });
        if is_config {
            self.configs.lock().unwrap().clear();
        }
        is_config
    }
}

/// `path`, then what TypeScript accepts in its place, in the order it tries.
fn candidates(base: &Path) -> Vec<PathBuf> {
    let extension = base.extension().and_then(|extension| extension.to_str());
    let mut found = Vec::new();
    if extension.is_some_and(|extension| EXTENSIONS.contains(&extension)) {
        found.push(base.to_path_buf());
    }
    // `./sum.js` in a TypeScript file means `./sum.ts`.
    let typescript_twins: &[&str] = match extension {
        Some("js") => &["ts", "tsx"],
        Some("jsx") => &["tsx"],
        Some("mjs") => &["mts"],
        Some("cjs") => &["cts"],
        _ => &[],
    };
    found.extend(
        typescript_twins
            .iter()
            .map(|twin| base.with_extension(twin)),
    );
    found.extend(EXTENSIONS.iter().map(|added| with_added(base, added)));
    let index = base.join("index");
    found.extend(EXTENSIONS.iter().map(|added| with_added(&index, added)));
    found
}

/// `path` with `.extension` behind it, whatever dots it already has.
fn with_added(path: &Path, extension: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".");
    name.push(extension);
    PathBuf::from(name)
}

/// What a `tsconfig.json` or `jsconfig.json` says about module lookup.
#[derive(Default)]
struct ModuleConfig {
    base_url: Option<PathBuf>,
    aliases: Vec<Alias>,
}

/// One entry of `paths`: `"@/*": ["./src/*"]`.
struct Alias {
    /// The pattern in front of its `*`, or the whole pattern without one.
    prefix: String,
    /// What follows the `*`. `None` for a pattern without one.
    suffix: Option<String>,
    /// Absolute paths, each with the `*` still in it.
    targets: Vec<String>,
}

impl Alias {
    /// What the `*` stands for in `source`, if the pattern matches.
    fn matched<'a>(&self, source: &'a str) -> Option<&'a str> {
        match &self.suffix {
            None => (source == self.prefix).then_some(""),
            Some(suffix) => source
                .strip_prefix(self.prefix.as_str())?
                .strip_suffix(suffix.as_str()),
        }
    }
}

impl ModuleConfig {
    /// Reads a config with the configs it extends and refers to. `read` holds
    /// the files this lookup has taken in already: a config is read once,
    /// however often it is named, so a config that names itself ends there.
    fn load(path: &Path, read: &mut HashSet<PathBuf>) -> Option<Self> {
        if !read.insert(path.to_path_buf()) {
            return None;
        }
        let text = std::fs::read_to_string(path).ok()?;
        let json: Value =
            serde_json::from_str(&without_trailing_commas(&without_comments(&text))).ok()?;
        let directory = path.parent()?;
        let mut config = Self::extended(&json, directory, read);

        let options = &json["compilerOptions"];
        if let Some(base_url) = options["baseUrl"].as_str() {
            config.base_url = Some(normalize(&directory.join(base_url)));
        }
        if let Some(paths) = options["paths"].as_object() {
            // `paths` are relative to `baseUrl`, and to the file that states
            // them when there is none.
            let relative_to = config.base_url.as_deref().unwrap_or(directory);
            config.aliases = paths
                .iter()
                .map(|(pattern, targets)| Alias::read(pattern, targets, relative_to))
                .collect();
        }
        config.refer(&json, directory, read);
        Some(config)
    }

    /// Takes in the configs named in `references`. A config at the top of a
    /// project often states nothing itself and only lists the configs that
    /// do, such as `tsconfig.app.json`. Which of them applies to a file is
    /// not worked out: their aliases are all tried, the config's own first.
    fn refer(&mut self, json: &Value, directory: &Path, read: &mut HashSet<PathBuf>) {
        let references = json["references"].as_array();
        let paths = references
            .into_iter()
            .flatten()
            .filter_map(|reference| reference["path"].as_str());
        let mut referred = Vec::new();
        for path in paths {
            let mut path = normalize(&directory.join(path));
            if path.is_dir() {
                path = path.join(CONFIG_FILES[0]);
            } else if path.extension().is_none() {
                path = with_added(&path, "json");
            }
            if let Some(other) = Self::load(&path, read) {
                self.base_url = self.base_url.take().or(other.base_url);
                referred.push(other.aliases);
            }
        }
        // Of two patterns that match equally well the later one is taken, so
        // the config's own come last and the first reference before them.
        let own = std::mem::take(&mut self.aliases);
        self.aliases = referred.into_iter().rev().flatten().chain(own).collect();
    }

    /// What the configs named in `extends` say, a later one over an earlier.
    /// A config from an installed package is left out.
    fn extended(json: &Value, directory: &Path, read: &mut HashSet<PathBuf>) -> Self {
        let mut config = Self::default();
        let extends = match &json["extends"] {
            Value::String(one) => vec![one.as_str()],
            Value::Array(many) => many.iter().filter_map(Value::as_str).collect(),
            _ => Vec::new(),
        };
        for parent in extends.into_iter().filter(|parent| parent.starts_with('.')) {
            let mut path = normalize(&directory.join(parent));
            if path.extension().is_none() {
                path = with_added(&path, "json");
            }
            if let Some(parent) = Self::load(&path, read) {
                config.base_url = parent.base_url.or(config.base_url);
                if !parent.aliases.is_empty() {
                    config.aliases = parent.aliases;
                }
            }
        }
        config
    }

    /// The places the best matching alias sends `source` to. The pattern with
    /// the longest text in front of its `*` wins, as in TypeScript.
    fn alias_targets(&self, source: &str) -> Vec<String> {
        self.aliases
            .iter()
            .filter_map(|alias| Some((alias, alias.matched(source)?)))
            .max_by_key(|(alias, _)| (alias.suffix.is_none(), alias.prefix.len()))
            .map(|(alias, star)| {
                alias
                    .targets
                    .iter()
                    .map(|target| target.replacen('*', star, 1))
                    .collect()
            })
            .unwrap_or_default()
    }
}

impl Alias {
    fn read(pattern: &str, targets: &Value, relative_to: &Path) -> Self {
        let (prefix, suffix) = match pattern.split_once('*') {
            Some((prefix, suffix)) => (prefix.to_string(), Some(suffix.to_string())),
            None => (pattern.to_string(), None),
        };
        let targets = targets
            .as_array()
            .map(|targets| {
                targets
                    .iter()
                    .filter_map(Value::as_str)
                    .map(|target| {
                        normalize(&relative_to.join(target))
                            .to_string_lossy()
                            .into_owned()
                    })
                    .collect()
            })
            .unwrap_or_default();
        Self {
            prefix,
            suffix,
            targets,
        }
    }
}

/// A config file may carry `//` and `/* */` comments, which JSON does not have.
fn without_comments(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(character) = rest.chars().next() {
        let taken = if rest.starts_with("//") {
            rest.find('\n').unwrap_or(rest.len())
        } else if rest.starts_with("/*") {
            rest.find("*/").map_or(rest.len(), |end| end + 2)
        } else {
            let kept = token_len(rest, character);
            out.push_str(&rest[..kept]);
            kept
        };
        rest = &rest[taken..];
    }
    out
}

/// A config file may end a list with a comma, which JSON does not allow.
fn without_trailing_commas(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(character) = rest.chars().next() {
        let taken = token_len(rest, character);
        let trailing = character == ',' && rest[1..].trim_start().starts_with(['}', ']']);
        if !trailing {
            out.push_str(&rest[..taken]);
        }
        rest = &rest[taken..];
    }
    out
}

/// The length of what `text` starts with: a whole string literal, so nothing
/// inside one is taken for a comment or a comma, or one character.
fn token_len(text: &str, first: char) -> usize {
    if first != '"' {
        return first.len_utf8();
    }
    let mut escaped = false;
    for (at, character) in text.char_indices().skip(1) {
        if !escaped && character == '"' {
            return at + 1;
        }
        escaped = !escaped && character == '\\';
    }
    text.len()
}

#[cfg(test)]
#[path = "ecma_tests.rs"]
mod tests;
