//! The SQLite file of one project: which files declare, link to and use
//! which names. Everything that knows SQL is in here.

use crate::database::ensure_auric_dir;
use crate::database::schema::auric_dir;
use rusqlite::{params, Connection, ErrorCode, Row};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// The index file inside a project's `.auric` folder.
pub const INDEX_FILE: &str = "code-index.db";

/// Raised whenever a table changes or a file would be stored differently: a
/// new column, another meaning of one, a query file that marks more or less
/// than before. An index of another version is emptied and filled again,
/// which is the only way unchanged source files get read a second time.
const SCHEMA_VERSION: i64 = 4;

/// What SQLite keeps beside the index file while it is open, by the ending
/// of its name. The empty ending is the index file itself.
const FILE_ENDINGS: [&str; 3] = ["", "-wal", "-shm"];

/// How long a read or a write waits for a file that another connection has
/// locked, such as a second instance of the app in the middle of a scan.
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// The query files as they were when the version above was last looked at. A
/// test compares it with the files, so a changed query cannot go out without
/// someone deciding about the version.
#[cfg(test)]
const QUERY_FILES_HASH: &str = "b849073df94a597c3524738e69bbdb0e93c974b4a8ae4191ce6b8a0333c071a9";

const SCHEMA: &str = r#"
CREATE TABLE files (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    language TEXT NOT NULL,
    modified_ms INTEGER NOT NULL,
    size INTEGER NOT NULL
);
CREATE TABLE declarations (
    file_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    line INTEGER NOT NULL,
    "column" INTEGER NOT NULL,
    exported INTEGER NOT NULL,
    member INTEGER NOT NULL
);
CREATE INDEX declarations_by_name ON declarations(name);
CREATE INDEX declarations_by_file ON declarations(file_id);
CREATE TABLE imports (
    file_id INTEGER NOT NULL,
    local_name TEXT,
    imported_name TEXT NOT NULL,
    exported_name TEXT,
    source TEXT NOT NULL,
    target_file TEXT
);
CREATE INDEX imports_by_file ON imports(file_id);
CREATE INDEX imports_by_target ON imports(target_file);
CREATE INDEX imports_of_every_name ON imports(target_file)
    WHERE local_name IS NULL AND exported_name IS NULL AND imported_name = '*';
CREATE INDEX imports_leading_nowhere ON imports(imported_name)
    WHERE target_file IS NULL AND local_name IS NOT NULL;
CREATE TABLE used_names (
    file_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (file_id, name)
) WITHOUT ROWID;
CREATE INDEX used_names_by_name ON used_names(name);
"#;

/// When a file was last indexed: its modification time and size then.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stamp {
    pub modified_ms: i64,
    pub size: u64,
}

/// What the index keeps of one file.
#[derive(Debug, Default)]
pub struct FileRecord {
    pub language: &'static str,
    pub declarations: Vec<DeclarationRow>,
    pub links: Vec<LinkRow>,
    pub used_names: Vec<String>,
}

/// A declaration other files can reach: one at the top of a file, or a member.
#[derive(Debug, PartialEq)]
pub struct DeclarationRow {
    pub name: String,
    pub kind: String,
    /// One-based.
    pub line: usize,
    /// One-based, in UTF-16 units.
    pub column: usize,
    pub exported: bool,
    pub member: bool,
}

/// A row of `imports`: a name a file takes from another file, or one it
/// gives out under a name that is not the declaration's own.
///
/// - `import { sum as add } from './sum'`: local `add`, imported `sum`.
/// - `export { sum as add } from './sum'`: imported `sum`, exported `add`.
/// - `export * from './sum'`: imported `*`, exported `*`.
/// - `export { sum as add }`: imported `sum`, exported `add`, and the target
///   is the file itself.
/// - `crate::shapes::SIDES` where it is used: imported `SIDES`, source
///   `crate::shapes`, no local and no exported name.
/// - `use super::*`: imported `*`, source `super`, no local and no exported
///   name. The file takes every name in and names none.
///
/// A link that leads to several files, as the import of a Go package does,
/// has one row for each of them.
#[derive(Clone, Debug, PartialEq)]
pub struct LinkRow {
    pub local_name: Option<String>,
    pub imported_name: String,
    pub exported_name: Option<String>,
    /// As written in the file. Empty for a name of the file itself.
    pub source: String,
    /// The file the source means. `None` when it could not be followed.
    pub target_file: Option<String>,
}

#[derive(Debug, PartialEq)]
pub struct StoredDeclaration {
    pub path: String,
    pub declaration: DeclarationRow,
}

#[derive(Debug, PartialEq)]
pub struct StoredLink {
    /// The row, to write a new target to.
    pub id: i64,
    /// The file the row belongs to.
    pub file: String,
    pub link: LinkRow,
}

/// The project index: which files declare, import and use which names. It is
/// a cache of what the source files say. Nothing in it is the only copy of
/// anything, so a file that is no database any more is replaced by an empty
/// one. A file that is merely busy is waited for and never replaced.
pub struct SymbolIndex {
    connection: Connection,
    path: PathBuf,
}

fn text(error: rusqlite::Error) -> String {
    error.to_string()
}

/// Whether an error says that the file is no database any more, as opposed
/// to one that is locked, read-only or out of reach.
fn is_damage(error: &rusqlite::Error) -> bool {
    matches!(
        error.sqlite_error_code(),
        Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)
    )
}

/// Switches a file to the write-ahead log, with which readers and the writer
/// do not wait for each other. SQLite refuses the switch at once while
/// another connection is making it, without the wait it was told to keep, so
/// the wait is kept here.
fn write_ahead(connection: &Connection) -> rusqlite::Result<()> {
    let started = Instant::now();
    loop {
        let switched =
            connection.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;");
        let busy = switched
            .as_ref()
            .is_err_and(|error| error.sqlite_error_code() == Some(ErrorCode::DatabaseBusy));
        if !busy || started.elapsed() >= BUSY_TIMEOUT {
            return switched;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// An index of this version with nothing in it, to compare a file with.
fn empty_index() -> rusqlite::Result<Connection> {
    let connection = Connection::open_in_memory()?;
    connection.execute_batch(SCHEMA)?;
    Ok(connection)
}

/// The tables and indexes of a database as the statements that made them.
fn layout_of(connection: &Connection) -> rusqlite::Result<Vec<String>> {
    let mut statement =
        connection.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY sql")?;
    let made_by = statement.query_map([], |row| row.get(0))?;
    made_by.collect()
}

fn with_ending(file: &Path, ending: &str) -> PathBuf {
    let mut name = file.as_os_str().to_owned();
    name.push(ending);
    PathBuf::from(name)
}

fn is_link(path: &Path) -> bool {
    let found = path.symlink_metadata();
    found.is_ok_and(|found| found.file_type().is_symlink())
}

/// Whether a folder that exists lies somewhere else than below the project,
/// once every link is followed.
fn leads_out_of(project_root: &Path, folder: &Path) -> bool {
    let real = |path: &Path| std::fs::canonicalize(path);
    match (real(project_root), real(folder)) {
        (Ok(root), Ok(folder)) => !folder.starts_with(root),
        _ => is_link(folder),
    }
}

const DECLARATION_COLUMNS: &str =
    r#"files.path, d.name, d.kind, d.line, d."column", d.exported, d.member"#;
const LINK_COLUMNS: &str = "i.rowid, files.path, i.local_name, i.imported_name, i.exported_name, \
                            i.source, i.target_file";

fn stored_declaration(row: &Row<'_>) -> rusqlite::Result<StoredDeclaration> {
    Ok(StoredDeclaration {
        path: row.get(0)?,
        declaration: DeclarationRow {
            name: row.get(1)?,
            kind: row.get(2)?,
            line: row.get(3)?,
            column: row.get(4)?,
            exported: row.get(5)?,
            member: row.get(6)?,
        },
    })
}

fn stored_link(row: &Row<'_>) -> rusqlite::Result<StoredLink> {
    Ok(StoredLink {
        id: row.get(0)?,
        file: row.get(1)?,
        link: LinkRow {
            local_name: row.get(2)?,
            imported_name: row.get(3)?,
            exported_name: row.get(4)?,
            source: row.get(5)?,
            target_file: row.get(6)?,
        },
    })
}

impl SymbolIndex {
    /// Opens the index of a project, creating it when it is missing. The
    /// index is written inside the project and nowhere else: where the
    /// `.auric` folder, the index file or one of the files SQLite keeps
    /// beside it is a link that leads somewhere else, nothing is opened.
    pub fn open(project_root: &Path) -> Result<Self, String> {
        let directory = auric_dir(project_root);
        let file = directory.join(INDEX_FILE);
        let files = FILE_ENDINGS.iter().map(|ending| with_ending(&file, ending));
        if leads_out_of(project_root, &directory) || files.into_iter().any(|file| is_link(&file)) {
            return Err(format!(
                "{} is a link and is left alone",
                file.to_string_lossy()
            ));
        }
        // A folder that is there is used as it is. Making it also writes
        // its `.gitignore`, and that file could be a link as well.
        if !directory.is_dir() {
            ensure_auric_dir(&project_root.to_string_lossy())?;
        }
        Self::open_at(&file)
    }

    /// Opens the index file at `path`. A file that is no database any more
    /// is deleted and started over. One that is busy, or cannot be opened
    /// for another reason, is left as it is and the reason is returned.
    pub fn open_at(path: &Path) -> Result<Self, String> {
        let checked = || {
            let index = Self::connect(path)?;
            index.check()?;
            Ok(index)
        };
        let opened = checked().or_else(|error| {
            if !is_damage(&error) {
                return Err(error);
            }
            for ending in FILE_ENDINGS {
                let _ = std::fs::remove_file(with_ending(path, ending));
            }
            checked()
        });
        opened.map_err(text)
    }

    /// A second connection to the same file. Readers and the one writer do
    /// not wait for each other, so questions are answered during a scan.
    pub fn reader(&self) -> Result<Self, String> {
        Self::connect(&self.path).map_err(text)
    }

    fn connect(path: &Path) -> rusqlite::Result<Self> {
        let connection = Connection::open(path)?;
        connection.busy_timeout(BUSY_TIMEOUT)?;
        write_ahead(&connection)?;
        let index = Self {
            connection,
            path: path.to_path_buf(),
        };
        index.prepare()?;
        Ok(index)
    }

    /// Leaves the file with the tables of this version. A file with other
    /// tables or another version is emptied where it lies and never deleted:
    /// another instance of the app may have it open.
    fn prepare(&self) -> rusqlite::Result<()> {
        if self.is_of_this_version()? {
            return Ok(());
        }
        self.in_transaction(|index| {
            // Another instance may have done it while this one waited.
            match index.is_of_this_version()? {
                true => Ok(()),
                false => index.start_over(),
            }
        })
    }

    fn is_of_this_version(&self) -> rusqlite::Result<bool> {
        let connection = &self.connection;
        let version: i64 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        Ok(version == SCHEMA_VERSION && layout_of(connection)? == layout_of(&empty_index()?)?)
    }

    fn start_over(&self) -> rusqlite::Result<()> {
        let connection = &self.connection;
        // A view goes before the tables it reads. Indexes and triggers go
        // with their table.
        for kind in ["view", "table"] {
            let mut named = connection.prepare(
                "SELECT name FROM sqlite_master WHERE type = ?1 AND name NOT LIKE 'sqlite_%'",
            )?;
            let names = named.query_map([kind], |row| row.get::<_, String>(0))?;
            for name in names.collect::<rusqlite::Result<Vec<_>>>()? {
                let quoted = name.replace('"', "\"\"");
                connection.execute_batch(&format!("DROP {kind} \"{quoted}\""))?;
            }
        }
        connection.execute_batch(&format!("{SCHEMA} PRAGMA user_version = {SCHEMA_VERSION};"))
    }

    /// Reads every page once. Damage in the middle of the file would
    /// otherwise show only later, as a query that fails for good.
    fn check(&self) -> rusqlite::Result<()> {
        let found: String = self
            .connection
            .query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
        if found == "ok" {
            return Ok(());
        }
        let damaged = rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT);
        Err(rusqlite::Error::SqliteFailure(damaged, Some(found)))
    }

    /// Runs several writes as one transaction: all of them or none, and one
    /// write to disk for all.
    pub fn batch<T>(&self, work: impl FnOnce(&Self) -> Result<T, String>) -> Result<T, String> {
        if !self.connection.is_autocommit() {
            return work(self);
        }
        self.begin().map_err(text)?;
        match work(self) {
            Ok(value) => {
                self.connection.execute_batch("COMMIT").map_err(text)?;
                Ok(value)
            }
            Err(error) => {
                let _ = self.connection.execute_batch("ROLLBACK");
                Err(error)
            }
        }
    }

    /// The same for work that speaks SQLite's errors.
    fn in_transaction<T>(
        &self,
        work: impl FnOnce(&Self) -> rusqlite::Result<T>,
    ) -> rusqlite::Result<T> {
        self.begin()?;
        let done = work(self);
        let end = if done.is_ok() { "COMMIT" } else { "ROLLBACK" };
        self.connection.execute_batch(end)?;
        done
    }

    /// Takes the write lock right away and waits for it if another
    /// connection has it. A transaction that reads first and asks for the
    /// lock later is refused without a wait when someone wrote in between.
    fn begin(&self) -> rusqlite::Result<()> {
        self.connection.execute_batch("BEGIN IMMEDIATE")
    }

    /// Replaces what is stored for a file.
    pub fn update(&self, path: &str, stamp: Stamp, record: &FileRecord) -> Result<(), String> {
        self.batch(|index| index.write(path, stamp, record).map_err(text))
    }

    fn write(&self, path: &str, stamp: Stamp, record: &FileRecord) -> rusqlite::Result<()> {
        let connection = &self.connection;
        let id: i64 = connection
            .prepare_cached(
                "INSERT INTO files (path, language, modified_ms, size) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(path) DO UPDATE SET
                    language = excluded.language,
                    modified_ms = excluded.modified_ms,
                    size = excluded.size
                 RETURNING id",
            )?
            .query_row(
                params![path, record.language, stamp.modified_ms, stamp.size as i64],
                |row| row.get(0),
            )?;
        self.clear(id)?;

        let mut insert = connection.prepare_cached(
            r#"INSERT INTO declarations (file_id, name, kind, line, "column", exported, member)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"#,
        )?;
        for declared in &record.declarations {
            insert.execute(params![
                id,
                declared.name,
                declared.kind,
                declared.line as i64,
                declared.column as i64,
                declared.exported,
                declared.member
            ])?;
        }
        let mut insert = connection.prepare_cached(
            "INSERT INTO imports
                (file_id, local_name, imported_name, exported_name, source, target_file)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for link in &record.links {
            insert.execute(params![
                id,
                link.local_name,
                link.imported_name,
                link.exported_name,
                link.source,
                link.target_file
            ])?;
        }
        let mut insert = connection
            .prepare_cached("INSERT OR IGNORE INTO used_names (file_id, name) VALUES (?1, ?2)")?;
        for name in &record.used_names {
            insert.execute(params![id, name])?;
        }
        Ok(())
    }

    /// Deletes the rows of a file, the file's own row excepted.
    fn clear(&self, id: i64) -> rusqlite::Result<()> {
        for table in ["declarations", "imports", "used_names"] {
            self.connection
                .prepare_cached(&format!("DELETE FROM {table} WHERE file_id = ?1"))?
                .execute([id])?;
        }
        Ok(())
    }

    /// Forgets a file. Imports that led to it lead nowhere from now on.
    pub fn remove(&self, path: &str) -> Result<(), String> {
        self.batch(|index| {
            let connection = &index.connection;
            let id = connection.query_row("SELECT id FROM files WHERE path = ?1", [path], |row| {
                row.get::<_, i64>(0)
            });
            let id = match id {
                Ok(id) => id,
                Err(rusqlite::Error::QueryReturnedNoRows) => return Ok(()),
                Err(error) => return Err(text(error)),
            };
            index.clear(id).map_err(text)?;
            connection
                .execute("DELETE FROM files WHERE id = ?1", [id])
                .map_err(text)?;
            connection
                .execute(
                    "UPDATE imports SET target_file = NULL WHERE target_file = ?1",
                    [path],
                )
                .map_err(text)?;
            Ok(())
        })
    }

    fn declarations_where(
        &self,
        condition: &str,
        values: &[&str],
    ) -> Result<Vec<StoredDeclaration>, String> {
        let sql = format!(
            r#"SELECT {DECLARATION_COLUMNS} FROM declarations d
               JOIN files ON files.id = d.file_id
               WHERE {condition} ORDER BY files.path, d.line, d."column""#
        );
        let mut statement = self.connection.prepare_cached(&sql).map_err(text)?;
        let rows = statement
            .query_map(rusqlite::params_from_iter(values), stored_declaration)
            .map_err(text)?;
        rows.collect::<Result<_, _>>().map_err(text)
    }

    /// Every stored declaration with this name, in any file.
    pub fn declarations_named(&self, name: &str) -> Result<Vec<StoredDeclaration>, String> {
        self.declarations_where("d.name = ?1", &[name])
    }

    /// The declarations with this name in one file.
    pub fn declarations_in(
        &self,
        file: &str,
        name: &str,
    ) -> Result<Vec<StoredDeclaration>, String> {
        self.declarations_where("d.name = ?1 AND files.path = ?2", &[name, file])
    }

    /// The files that use a name, by its spelling.
    pub fn files_using_name(&self, name: &str) -> Result<Vec<String>, String> {
        let mut statement = self
            .connection
            .prepare_cached(
                "SELECT files.path FROM used_names u JOIN files ON files.id = u.file_id
                 WHERE u.name = ?1 ORDER BY files.path",
            )
            .map_err(text)?;
        let rows = statement
            .query_map([name], |row| row.get(0))
            .map_err(text)?;
        rows.collect::<Result<_, _>>().map_err(text)
    }

    fn links_where(&self, condition: &str, values: &[&str]) -> Result<Vec<StoredLink>, String> {
        let sql = format!(
            "SELECT {LINK_COLUMNS} FROM imports i JOIN files ON files.id = i.file_id
             WHERE {condition} ORDER BY files.path, i.rowid"
        );
        let mut statement = self.connection.prepare_cached(&sql).map_err(text)?;
        let rows = statement
            .query_map(rusqlite::params_from_iter(values), stored_link)
            .map_err(text)?;
        rows.collect::<Result<_, _>>().map_err(text)
    }

    /// The links that lead to a file: who imports from it and who passes its
    /// names on. The file's own exports under other names are among them.
    pub fn importers_of(&self, file: &str) -> Result<Vec<StoredLink>, String> {
        self.links_where("i.target_file = ?1", &[file])
    }

    /// The links by which a file takes in every name of `file` without
    /// naming one, as `use super::*` does.
    pub fn takers_of_every_name(&self, file: &str) -> Result<Vec<StoredLink>, String> {
        let taking = "i.target_file = ?1 AND i.local_name IS NULL
                      AND i.exported_name IS NULL AND i.imported_name = '*'";
        self.links_where(taking, &[file])
    }

    /// The imports of a name that lead to no file of the project: from an
    /// installed library, or from a place the lookup of the language does
    /// not find.
    pub fn imports_leading_nowhere(&self, imported: &str) -> Result<Vec<StoredLink>, String> {
        let nowhere = "i.target_file IS NULL AND i.local_name IS NOT NULL
                       AND i.imported_name = ?1";
        self.links_where(nowhere, &[imported])
    }

    /// The links of one file: what it imports and what it passes on.
    pub fn links_of(&self, file: &str) -> Result<Vec<StoredLink>, String> {
        self.links_where("files.path = ?1", &[file])
    }

    /// The links whose target has to be looked up again: those that lead
    /// nowhere, or every link that names a source when `all` is set.
    pub fn links_to_resolve(&self, all: bool) -> Result<Vec<StoredLink>, String> {
        let condition = if all {
            "i.source <> ''"
        } else {
            "i.target_file IS NULL"
        };
        self.links_where(condition, &[])
    }

    /// The links that lead to a file right in `folder`.
    pub fn links_into(&self, folder: &str) -> Result<Vec<StoredLink>, String> {
        // Every path below the folder sorts between these two.
        let (first, behind) = (format!("{folder}/"), format!("{folder}0"));
        let below = "i.target_file >= ?1 AND i.target_file < ?2";
        let mut found = self.links_where(below, &[&first, &behind])?;
        found.retain(|stored| {
            let target = stored.link.target_file.as_deref().unwrap_or_default();
            !target[first.len()..].contains('/')
        });
        Ok(found)
    }

    /// Writes anew where one link leads. `rows` are the rows it has now, one
    /// for each file it led to; it gets one for each of `targets`, or one
    /// that leads nowhere.
    pub fn set_targets(&self, rows: &[StoredLink], targets: &[String]) -> Result<(), String> {
        let Some(StoredLink { file, link, .. }) = rows.first() else {
            return Ok(());
        };
        let connection = &self.connection;
        for row in rows {
            connection
                .execute("DELETE FROM imports WHERE rowid = ?1", [row.id])
                .map_err(text)?;
        }
        let mut targets: Vec<Option<&str>> = targets.iter().map(|target| Some(&**target)).collect();
        if targets.is_empty() {
            targets.push(None);
        }
        for target in targets {
            connection
                .execute(
                    "INSERT INTO imports
                        (file_id, local_name, imported_name, exported_name, source, target_file)
                     SELECT id, ?2, ?3, ?4, ?5, ?6 FROM files WHERE path = ?1",
                    params![
                        file,
                        link.local_name,
                        link.imported_name,
                        link.exported_name,
                        link.source,
                        target
                    ],
                )
                .map_err(text)?;
        }
        Ok(())
    }

    /// Every indexed file with its stamp.
    pub fn stamps(&self) -> Result<HashMap<String, Stamp>, String> {
        self.stamps_where("1", &[])
    }

    /// The stamp of the file at `path` and of every indexed file below it.
    pub fn stamps_at(&self, path: &str) -> Result<HashMap<String, Stamp>, String> {
        // Every path below a folder sorts between these two.
        let (first, behind) = (format!("{path}/"), format!("{path}0"));
        let at_or_below = "path = ?1 OR (path >= ?2 AND path < ?3)";
        self.stamps_where(at_or_below, &[path, &first, &behind])
    }

    fn stamps_where(
        &self,
        condition: &str,
        values: &[&str],
    ) -> Result<HashMap<String, Stamp>, String> {
        let sql = format!("SELECT path, modified_ms, size FROM files WHERE {condition}");
        let mut statement = self.connection.prepare_cached(&sql).map_err(text)?;
        let rows = statement
            .query_map(rusqlite::params_from_iter(values), |row| {
                let stamp = Stamp {
                    modified_ms: row.get(1)?,
                    size: row.get::<_, i64>(2)? as u64,
                };
                Ok((row.get(0)?, stamp))
            })
            .map_err(text)?;
        rows.collect::<Result<_, _>>().map_err(text)
    }

    pub fn file_count(&self) -> Result<usize, String> {
        self.connection
            .query_row("SELECT count(*) FROM files", [], |row| row.get(0))
            .map_err(text)
    }
}

#[cfg(test)]
#[path = "symbol_index_tests.rs"]
mod tests;
