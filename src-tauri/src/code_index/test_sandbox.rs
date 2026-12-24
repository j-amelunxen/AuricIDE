//! What tests of whole projects share: a project written from literal files, with a
//! folder beside it that does not belong to it.

use super::answers::CodeLocation;
use super::indexer::Indexer;
use super::navigator::Navigator;
use super::test_project::offset_of;
use std::path::{Path, PathBuf};

pub struct Sandbox {
    folder: tempfile::TempDir,
    pub root: PathBuf,
}

impl Sandbox {
    pub fn with(files: &[(&str, &str)]) -> Self {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().join("project");
        std::fs::create_dir_all(&root).unwrap();
        let sandbox = Self { folder, root };
        for (path, text) in files {
            sandbox.write(path, text);
        }
        sandbox
    }

    /// The folder the project lies in. What is written here is outside.
    pub fn around(&self) -> &Path {
        self.folder.path()
    }

    pub fn write(&self, relative: &str, text: &str) {
        self.write_bytes(relative, text.as_bytes());
    }

    pub fn write_bytes(&self, relative: &str, bytes: &[u8]) {
        let path = self.root.join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    pub fn write_outside(&self, relative: &str, text: &str) {
        let path = self.around().join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    pub fn path(&self, relative: &str) -> String {
        self.root.join(relative).to_string_lossy().into_owned()
    }

    pub fn indexer(&self) -> Indexer {
        Indexer::open(&self.root, |_| {}).expect("the index opens")
    }

    pub fn scanned(&self) -> Indexer {
        let indexer = self.indexer();
        indexer.scan();
        indexer
    }

    /// `path:line:column`, with ` ?` behind a candidate.
    pub fn spell(&self, found: &[CodeLocation]) -> Vec<String> {
        let spelled = |found: &CodeLocation| {
            let path = Path::new(&found.path);
            let path = path.strip_prefix(&self.root).unwrap_or(path);
            let mark = if found.candidate { " ?" } else { "" };
            format!("{}:{}:{}{mark}", path.display(), found.line, found.column)
        };
        found.iter().map(spelled).collect()
    }

    pub fn declarations_at(
        &self,
        indexer: &Indexer,
        file: &str,
        snippet: &str,
        word: &str,
    ) -> Vec<CodeLocation> {
        let text = std::fs::read_to_string(self.path(file)).unwrap();
        let offset = offset_of(&text, snippet, word);
        Navigator::in_project(indexer.project())
            .declarations(&self.path(file), &text, offset)
            .unwrap()
    }

    pub fn declarations(
        &self,
        indexer: &Indexer,
        file: &str,
        snippet: &str,
        word: &str,
    ) -> Vec<String> {
        self.spell(&self.declarations_at(indexer, file, snippet, word))
    }

    pub fn usages(&self, indexer: &Indexer, file: &str, snippet: &str, word: &str) -> Vec<String> {
        let text = std::fs::read_to_string(self.path(file)).unwrap();
        let offset = offset_of(&text, snippet, word);
        let found = Navigator::in_project(indexer.project())
            .usages(&self.path(file), &text, offset)
            .unwrap();
        self.spell(&found.locations)
    }
}
