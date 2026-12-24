//! Keeps the index of one project in line with its files: the scan when the
//! project opens, the changes the file watcher reports, and resolving links
//! again when imports may lead somewhere else.

use super::file_record::record;
use super::file_symbols::FileSymbols;
use super::index_status::{IndexState, IndexStatus, ReportedStatus};
use super::languages::LanguageSpec;
use super::project::Project;
use super::source_files::{is_skipped_path, source_files, source_files_at, SourceFile};
use super::symbol_index::{FileRecord, Stamp, StoredLink, SymbolIndex};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};

/// How many files a scan writes in one transaction, and reports as one step.
const WRITE_BATCH: usize = 64;

/// What one scan did.
#[derive(Debug, Default, PartialEq)]
pub struct ScanSummary {
    /// Source files in the project.
    pub files: usize,
    /// Files that were new or changed and were read again.
    pub parsed: usize,
    /// Entries of files that are gone.
    pub removed: usize,
}

/// Fills the index of one project and keeps it current.
pub struct Indexer {
    project: Arc<Project>,
    /// The one connection that writes.
    index: Mutex<SymbolIndex>,
    status: ReportedStatus,
    unwritten: Mutex<Unwritten>,
}

/// What could not be written to the index, for as long as another instance
/// of the app held the file or the disk was full. The next batch of changes
/// tries it again.
#[derive(Default)]
struct Unwritten {
    /// To be compared with the disk again.
    paths: Vec<String>,
    /// Every link has to be looked up again.
    links: bool,
}

impl Indexer {
    /// Opens the project's index file. `on_status` is called whenever the
    /// status changes.
    pub fn open(
        project_root: &Path,
        on_status: impl Fn(&IndexStatus) + Send + Sync + 'static,
    ) -> Result<Self, String> {
        Self::open_with(project_root, SymbolIndex::open(project_root)?, on_status)
    }

    /// The same with an index file that lies somewhere else.
    pub fn open_with(
        project_root: &Path,
        index: SymbolIndex,
        on_status: impl Fn(&IndexStatus) + Send + Sync + 'static,
    ) -> Result<Self, String> {
        let project = Project::new(project_root, index.reader()?);
        Ok(Self {
            project: Arc::new(project),
            index: Mutex::new(index),
            status: ReportedStatus::new(&project_root.to_string_lossy(), on_status),
            unwritten: Mutex::default(),
        })
    }

    pub fn project(&self) -> &Arc<Project> {
        &self.project
    }

    pub fn status(&self) -> IndexStatus {
        self.status.current()
    }

    /// Brings the index in line with the files of the project: reads the new
    /// and changed ones, forgets the deleted ones. Takes as long as the files
    /// take to parse, so it belongs on a background thread.
    pub fn scan(&self) -> ScanSummary {
        self.status.set(|status| {
            status.state = IndexState::Scanning;
            status.indexed = 0;
            status.total = 0;
        });
        let files = source_files(self.project.root());
        let known = self.known();
        let on_disk: HashSet<&str> = files.iter().map(|file| file.path.as_str()).collect();
        let gone: Vec<&String> = known
            .keys()
            .filter(|path| !on_disk.contains(path.as_str()))
            .collect();
        let forgotten = self.forget(&gone);
        self.or_later(forgotten, gone.iter().copied());

        let (unchanged, changed): (Vec<SourceFile>, Vec<SourceFile>) = files
            .into_iter()
            .partition(|file| known.get(&file.path) == Some(&file.stamp));
        let summary = ScanSummary {
            files: unchanged.len() + changed.len(),
            parsed: changed.len(),
            removed: gone.len(),
        };
        self.status.set(|status| {
            status.indexed = unchanged.len();
            status.total = summary.files;
        });
        // On a first scan every link is looked up while its file is read.
        // Later a new file may be what a stored link was waiting for.
        let joined: HashSet<String> = changed
            .iter()
            .filter(|file| !known.is_empty() && !known.contains_key(&file.path))
            .flat_map(|file| folders_a_new_file_changes(&file.path))
            .collect();
        self.read_in_parallel(&changed);
        if !gone.is_empty() || !joined.is_empty() {
            let resolved = self.resolve_links(false, &joined);
            self.links_or_later(resolved);
        }
        // `indexed` has counted what was written. It is short of `total`
        // when a write failed.
        self.status.set(|status| status.state = IndexState::Ready);
        summary
    }

    /// The files the index has, each with its stamp. An index that cannot
    /// be read knows no file, so every file is read again.
    fn known(&self) -> HashMap<String, Stamp> {
        let stamps = self.index.lock().unwrap().stamps();
        stamps.unwrap_or_else(|error| {
            eprintln!("Code index: {error}");
            HashMap::new()
        })
    }

    fn forget(&self, paths: &[&String]) -> Result<(), String> {
        if paths.is_empty() {
            return Ok(());
        }
        let index = self.index.lock().unwrap();
        index.batch(|index| paths.iter().try_for_each(|path| index.remove(path)))
    }

    /// Notes the paths of a write that failed. The index is a cache: a
    /// failed write costs an answer and not data, so it is logged and tried
    /// again with the next batch of changes.
    fn or_later<'a>(
        &self,
        written: Result<(), String>,
        paths: impl IntoIterator<Item = &'a String>,
    ) {
        if let Err(error) = written {
            eprintln!("Code index: {error}");
            self.later(paths);
        }
    }

    fn later<'a>(&self, paths: impl IntoIterator<Item = &'a String>) {
        let mut unwritten = self.unwritten.lock().unwrap();
        unwritten.paths.extend(paths.into_iter().cloned());
    }

    /// The same for the links of the project.
    fn links_or_later(&self, resolved: Result<(), String>) {
        if let Err(error) = resolved {
            eprintln!("Code index: {error}");
            self.unwritten.lock().unwrap().links = true;
        }
    }

    /// Parses files on several threads and writes their records on this one.
    fn read_in_parallel(&self, files: &[SourceFile]) {
        let workers = std::thread::available_parallelism()
            .map_or(2, |cores| cores.get().saturating_sub(1))
            .clamp(1, 8);
        let next = AtomicUsize::new(0);
        let (sender, receiver) = mpsc::channel::<(&SourceFile, FileRecord)>();
        std::thread::scope(|scope| {
            for _ in 0..workers {
                let sender = sender.clone();
                let next = &next;
                scope.spawn(move || {
                    while let Some(file) = files.get(next.fetch_add(1, Ordering::Relaxed)) {
                        let record = self.read(file);
                        if sender.send((file, record)).is_err() {
                            break;
                        }
                    }
                });
            }
            drop(sender);

            let mut waiting = Vec::with_capacity(WRITE_BATCH);
            let store = |waiting: &mut Vec<(&SourceFile, FileRecord)>| {
                let stored = self.store(waiting);
                self.or_later(stored, waiting.iter().map(|(file, _)| &file.path));
                waiting.clear();
            };
            for read in receiver {
                waiting.push(read);
                if waiting.len() == WRITE_BATCH {
                    store(&mut waiting);
                }
            }
            store(&mut waiting);
        });
    }

    /// Writes what was read of some files as one transaction. Only files
    /// that were written count as indexed.
    fn store(&self, read: &[(&SourceFile, FileRecord)]) -> Result<(), String> {
        if read.is_empty() {
            return Ok(());
        }
        let index = self.index.lock().unwrap();
        index.batch(|index| {
            let mut files = read.iter();
            files.try_for_each(|(file, record)| index.update(&file.path, file.stamp, record))
        })?;
        drop(index);
        self.status.progress(read.len());
        Ok(())
    }

    /// What the index keeps of a file a scan found. A scan reads on several
    /// threads and would push the editor's text out of the one place a
    /// parsed text is kept, so it parses for itself.
    fn read(&self, file: &SourceFile) -> FileRecord {
        let read = || {
            let text = std::fs::read_to_string(&file.path).ok()?;
            let symbols = FileSymbols::parse(file.spec, &text).ok()?;
            Some(self.record(file, &text, &symbols))
        };
        read().unwrap_or_else(|| no_text(file))
    }

    /// The same for a file the watcher reported. A file that was just saved
    /// from the editor is often the text it last asked about, and that one
    /// is not parsed again.
    fn read_changed(&self, file: &SourceFile) -> FileRecord {
        let read = || {
            let text = std::fs::read_to_string(&file.path).ok()?;
            let symbols = FileSymbols::parse_shared(file.spec, &text).ok()?;
            Some(self.record(file, &text, &symbols))
        };
        read().unwrap_or_else(|| no_text(file))
    }

    fn record(&self, file: &SourceFile, text: &str, symbols: &FileSymbols) -> FileRecord {
        let targets = |source: &str| self.project.resolve(file.spec, &file.path, source);
        record(file.spec.name, &file.path, text, symbols, targets)
    }

    /// Takes in a batch of changed paths as the file watcher reports them:
    /// files that were written, created or deleted, and folders that appeared
    /// or went away. What an earlier batch or scan could not write is tried
    /// again first.
    pub fn apply_changes(&self, changed_files: &[String]) {
        let waiting = std::mem::take(&mut *self.unwritten.lock().unwrap());
        // A write that fails has waited for the file as long as SQLite
        // waits, so what follows it in the batch is not tried one by one.
        let mut failed = false;
        let mut seen = HashSet::new();
        let mut config_changed = waiting.links;
        // A file that came or went can change where imports lead.
        let mut files_changed = false;
        // The folders in which a new file may change where a link leads.
        let mut joined = HashSet::new();
        let batch = waiting.paths.iter().chain(changed_files);
        for path in batch.filter(|path| seen.insert(path.as_str())) {
            config_changed |= self.project.file_changed(path);
            if is_skipped_path(self.project.root(), path) {
                continue;
            }
            if failed {
                self.later([path]);
                continue;
            }
            match self.apply_change(path, &mut joined) {
                Ok(changed) => files_changed |= changed,
                Err(error) => {
                    self.or_later(Err(error), [path]);
                    failed = true;
                }
            }
        }
        if failed {
            // The links are looked up once the files they may lead to are in.
            self.unwritten.lock().unwrap().links = true;
        } else if config_changed || files_changed {
            let resolved = self.resolve_links(config_changed, &joined);
            self.links_or_later(resolved);
        }
        if !files_changed {
            return;
        }
        let count = self.index.lock().unwrap().file_count();
        if let Ok(count) = count {
            self.status.set(|status| {
                if status.state == IndexState::Ready {
                    status.indexed = count;
                    status.total = count;
                }
            });
        }
    }

    /// Brings the index in line with the disk at and below one changed path.
    /// `true` when a file was added or removed. The folders an added file
    /// changes links in go into `joined`.
    fn apply_change(&self, path: &str, joined: &mut HashSet<String>) -> Result<bool, String> {
        let project = &self.project;
        let on_disk = source_files_at(project.root(), project.real_root(), path);
        let known = self.index.lock().unwrap().stamps_at(path)?;
        let present: HashSet<&str> = on_disk.iter().map(|file| file.path.as_str()).collect();
        let gone: Vec<&String> = known
            .keys()
            .filter(|known| !present.contains(known.as_str()))
            .collect();
        self.forget(&gone)?;

        let changed: Vec<&SourceFile> = on_disk
            .iter()
            .filter(|file| known.get(&file.path) != Some(&file.stamp))
            .collect();
        let added: Vec<&&SourceFile> = changed
            .iter()
            .filter(|file| !known.contains_key(&file.path))
            .collect();
        joined.extend(
            added
                .iter()
                .flat_map(|file| folders_a_new_file_changes(&file.path)),
        );
        let read: Vec<_> = changed
            .iter()
            .map(|file| (*file, self.read_changed(file)))
            .collect();
        self.store(&read)?;
        Ok(!added.is_empty() || !gone.is_empty())
    }

    /// Looks up again where links lead: those that lead nowhere and those
    /// that lead into a folder that got a new file, or all of them after a
    /// configuration change.
    fn resolve_links(&self, all: bool, joined: &HashSet<String>) -> Result<(), String> {
        let index = self.index.lock().unwrap();
        index.batch(|index| {
            let mut stale = index.links_to_resolve(all)?;
            for folder in joined.iter().filter(|_| !all) {
                stale.extend(index.links_into(folder)?);
            }
            // The rows of one link: it has one for each file it leads to.
            let mut links: BTreeMap<_, Vec<StoredLink>> = BTreeMap::new();
            for stored in stale {
                let link = stored.link.clone();
                let written = (link.local_name, link.imported_name, link.exported_name);
                let key = (stored.file.clone(), link.source, written);
                links.entry(key).or_default().push(stored);
            }
            for ((file, source, _), rows) in links {
                let Some(spec) = LanguageSpec::for_path(&file) else {
                    continue;
                };
                let targets = self.project.resolve(spec, &file, &source);
                let stored = rows.iter().filter_map(|row| row.link.target_file.as_ref());
                if !stored.eq(targets.iter()) {
                    index.set_targets(&rows, &targets)?;
                }
            }
            Ok(())
        })
    }
}

/// The folders in which a new file can change where a link leads: its own,
/// where it may be what a link waited for or come before the file a link
/// found, and the folder of its name beside it, whose index file it takes
/// the place of.
fn folders_a_new_file_changes(path: &str) -> Vec<String> {
    let path = Path::new(path);
    let Some(folder) = path.parent() else {
        return Vec::new();
    };
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let named_alike = name.split('.').next().map(|name| folder.join(name));
    let folders = std::iter::once(folder.to_path_buf()).chain(named_alike);
    folders
        .map(|folder| folder.to_string_lossy().into_owned())
        .collect()
}

/// What the index keeps of a file that cannot be read as text, or not at
/// all: its stamp and nothing else. What the index had of it is out of date,
/// and reading it again would go no better before it changes.
fn no_text(file: &SourceFile) -> FileRecord {
    FileRecord {
        language: file.spec.name,
        ..FileRecord::default()
    }
}

#[cfg(test)]
#[path = "indexer_tests.rs"]
mod tests;
