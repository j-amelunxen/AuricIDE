//! A copy of the fixture project in a temporary folder, for the tests that
//! index it, change it and ask questions about it.

use super::answers::CodeLocation;
use super::indexer::Indexer;
use super::languages::LanguageSpec;
use crate::commands::fs_utils::copy_dir_recursive;
use std::path::{Path, PathBuf};

/// The source fixtures: a small project with every kind of import.
pub const FIXTURE: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/src/code_index/fixtures/project"
);

/// The fixture projects of the other languages lie next to it, one folder
/// each: `python`, `rust`, `go`, `commonjs`.
fn fixture(name: &str) -> PathBuf {
    Path::new(FIXTURE).with_file_name(name)
}

/// Where `source` leads when it stands in a file of a fixture project, as
/// paths inside that project.
pub fn leads_to(fixture_name: &str, from: &str, source: &str) -> Vec<String> {
    let root = fixture(fixture_name);
    let spec = LanguageSpec::for_path(from).expect("a known file type");
    let targets = spec.resolver(&root).resolve(&root.join(from), source);
    let inside = |target: PathBuf| {
        let inside = target.strip_prefix(&root).expect("a file of the project");
        inside.to_string_lossy().into_owned()
    };
    targets.into_iter().map(inside).collect()
}

/// Paths inside a fixture project, as `leads_to` gives them.
pub fn files(paths: &[&str]) -> Vec<String> {
    paths.iter().map(|path| path.to_string()).collect()
}

pub struct TestProject {
    // Deleted when the test ends.
    _folder: tempfile::TempDir,
    pub root: PathBuf,
}

impl TestProject {
    pub fn copy() -> Self {
        Self::copy_of("project")
    }

    /// A copy of the fixture project with this name.
    pub fn copy_of(name: &str) -> Self {
        let folder = tempfile::tempdir().expect("a temporary folder");
        let root = folder.path().join("project");
        copy_dir_recursive(&fixture(name), &root).expect("the fixture project is copied");
        Self {
            _folder: folder,
            root,
        }
    }

    /// The project root as text, the way the frontend names a project.
    pub fn root_text(&self) -> String {
        self.root.to_string_lossy().into_owned()
    }

    pub fn path(&self, relative: &str) -> String {
        self.root.join(relative).to_string_lossy().into_owned()
    }

    pub fn read(&self, relative: &str) -> String {
        std::fs::read_to_string(self.path(relative)).expect("the file exists")
    }

    pub fn write(&self, relative: &str, text: &str) {
        let path = self.root.join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    pub fn remove(&self, relative: &str) {
        std::fs::remove_file(self.path(relative)).unwrap();
    }

    /// An indexer for the project that reports its status to nobody.
    pub fn indexer(&self) -> Indexer {
        Indexer::open(&self.root, |_| {}).expect("the index opens")
    }

    /// The project with its index filled.
    pub fn scanned(&self) -> Indexer {
        let indexer = self.indexer();
        indexer.scan();
        indexer
    }

    /// A location as the tests spell it: path inside the project, line, the
    /// text at its column, and whether it is a candidate.
    pub fn spelled(&self, location: &CodeLocation) -> (String, usize, String, bool) {
        let relative = Path::new(&location.path)
            .strip_prefix(&self.root)
            .expect("a path in the project")
            .to_string_lossy()
            .into_owned();
        let units: Vec<u16> = location.line_text.encode_utf16().collect();
        let from = location.column - 1;
        let name = String::from_utf16_lossy(&units[from..from + location.length]);
        (relative, location.line, name, location.candidate)
    }
}

/// The UTF-16 offset of `word` inside the first place `snippet` stands in
/// `text`. The snippet gives a short word enough context to be found once.
pub fn offset_of(text: &str, snippet: &str, word: &str) -> usize {
    let at = text.find(snippet).expect("the snippet is in the text");
    let inside = snippet.find(word).expect("the word is in the snippet");
    text[..at + inside].encode_utf16().count()
}
