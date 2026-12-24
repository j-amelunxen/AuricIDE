use super::{
    DeclarationRow, FileRecord, LinkRow, Stamp, SymbolIndex, INDEX_FILE, QUERY_FILES_HASH,
    SCHEMA_VERSION,
};
use sha2::{Digest, Sha256};
use std::path::Path;
use walkdir::WalkDir;

const SUM: &str = "/workspace/src/sum.ts";
const MAIN: &str = "/workspace/src/main.ts";
const STAMP: Stamp = Stamp {
    modified_ms: 1_000,
    size: 10,
};

fn open(folder: &Path) -> SymbolIndex {
    SymbolIndex::open(folder).expect("the index opens")
}

fn declaration(name: &str, line: usize, exported: bool, member: bool) -> DeclarationRow {
    DeclarationRow {
        name: name.to_string(),
        kind: if member { "method" } else { "function" }.to_string(),
        line,
        column: 17,
        exported,
        member,
    }
}

fn import(local: &str, imported: &str, target: Option<&str>) -> LinkRow {
    LinkRow {
        local_name: Some(local.to_string()),
        imported_name: imported.to_string(),
        exported_name: None,
        source: "./sum".to_string(),
        target_file: target.map(str::to_string),
    }
}

fn sum_record() -> FileRecord {
    FileRecord {
        language: "typescript",
        declarations: vec![
            declaration("sum", 3, true, false),
            declaration("send", 9, false, true),
        ],
        links: Vec::new(),
        used_names: vec!["values".to_string()],
    }
}

fn main_record() -> FileRecord {
    FileRecord {
        language: "typescript",
        declarations: Vec::new(),
        links: vec![import("add", "sum", Some(SUM))],
        used_names: vec!["add".to_string(), "console".to_string()],
    }
}

fn filled(folder: &Path) -> SymbolIndex {
    let index = open(folder);
    index.update(SUM, STAMP, &sum_record()).unwrap();
    index.update(MAIN, STAMP, &main_record()).unwrap();
    index
}

#[test]
fn the_index_file_lies_in_the_auric_folder() {
    let folder = tempfile::tempdir().unwrap();
    open(folder.path());
    assert!(folder.path().join(".auric").join(INDEX_FILE).is_file());
    assert_eq!(INDEX_FILE, "code-index.db");
}

#[test]
fn the_index_has_the_four_tables() {
    let folder = tempfile::tempdir().unwrap();
    let index = open(folder.path());
    let mut statement = index
        .connection
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .unwrap();
    let tables: Vec<String> = statement
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(tables, ["declarations", "files", "imports", "used_names"]);
}

#[test]
fn the_index_file_is_in_wal_mode() {
    let folder = tempfile::tempdir().unwrap();
    let index = open(folder.path());
    let mode: String = index
        .connection
        .query_row("PRAGMA journal_mode", [], |row| row.get(0))
        .unwrap();
    assert_eq!(mode, "wal");
}

#[test]
fn declarations_are_found_by_name() {
    let folder = tempfile::tempdir().unwrap();
    let index = filled(folder.path());
    let found = index.declarations_named("sum").unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].path, SUM);
    assert_eq!(found[0].declaration, declaration("sum", 3, true, false));
    assert!(index.declarations_named("add").unwrap().is_empty());
    assert_eq!(index.declarations_in(SUM, "send").unwrap().len(), 1);
    assert!(index.declarations_in(MAIN, "send").unwrap().is_empty());
}

#[test]
fn files_are_found_by_a_name_they_use() {
    let folder = tempfile::tempdir().unwrap();
    let index = filled(folder.path());
    assert_eq!(index.files_using_name("console").unwrap(), [MAIN]);
    assert_eq!(index.files_using_name("values").unwrap(), [SUM]);
    assert!(index.files_using_name("sum").unwrap().is_empty());
}

#[test]
fn importers_are_found_by_the_file_they_import() {
    let folder = tempfile::tempdir().unwrap();
    let index = filled(folder.path());
    let importers = index.importers_of(SUM).unwrap();
    assert_eq!(importers.len(), 1);
    assert_eq!(importers[0].file, MAIN);
    assert_eq!(importers[0].link, import("add", "sum", Some(SUM)));
    assert!(index.importers_of(MAIN).unwrap().is_empty());
    assert_eq!(index.links_of(MAIN).unwrap().len(), 1);
}

#[test]
fn an_update_replaces_what_was_stored_for_the_file() {
    let folder = tempfile::tempdir().unwrap();
    let index = filled(folder.path());
    let record = FileRecord {
        language: "typescript",
        declarations: vec![declaration("total", 1, true, false)],
        links: Vec::new(),
        used_names: Vec::new(),
    };
    let newer = Stamp {
        modified_ms: 2_000,
        size: 20,
    };
    index.update(SUM, newer, &record).unwrap();
    assert!(index.declarations_named("sum").unwrap().is_empty());
    assert!(index.files_using_name("values").unwrap().is_empty());
    assert_eq!(index.declarations_named("total").unwrap().len(), 1);
    assert_eq!(index.stamps().unwrap()[SUM], newer);
    assert_eq!(index.file_count().unwrap(), 2);
}

#[test]
fn a_removed_file_leaves_nothing_and_its_importers_lead_nowhere() {
    let folder = tempfile::tempdir().unwrap();
    let index = filled(folder.path());
    index.remove(SUM).unwrap();
    assert!(index.declarations_named("sum").unwrap().is_empty());
    assert!(index.files_using_name("values").unwrap().is_empty());
    assert_eq!(index.file_count().unwrap(), 1);
    let unresolved = index.links_to_resolve(false).unwrap();
    assert_eq!(unresolved.len(), 1);
    assert_eq!(unresolved[0].link, import("add", "sum", None));

    index
        .set_targets(&unresolved[..1], &[SUM.to_string()])
        .unwrap();
    assert!(index.links_to_resolve(false).unwrap().is_empty());
    assert_eq!(index.links_to_resolve(true).unwrap().len(), 1);
    // Removing what is not there is fine.
    index.remove(SUM).unwrap();
}

#[test]
fn a_batch_that_fails_writes_nothing() {
    let folder = tempfile::tempdir().unwrap();
    let index = open(folder.path());
    let failed: Result<(), String> = index.batch(|index| {
        index.update(SUM, STAMP, &sum_record())?;
        Err("stop".to_string())
    });
    assert_eq!(failed, Err("stop".to_string()));
    assert_eq!(index.file_count().unwrap(), 0);
}

#[test]
fn a_second_connection_reads_what_the_first_wrote() {
    let folder = tempfile::tempdir().unwrap();
    let index = filled(folder.path());
    let reader = index.reader().unwrap();
    assert_eq!(reader.declarations_named("sum").unwrap().len(), 1);
}

#[test]
fn the_index_survives_being_reopened() {
    let folder = tempfile::tempdir().unwrap();
    drop(filled(folder.path()));
    assert_eq!(open(folder.path()).file_count().unwrap(), 2);
}

#[test]
fn an_index_of_another_schema_version_starts_empty() {
    let folder = tempfile::tempdir().unwrap();
    let index = filled(folder.path());
    index
        .connection
        .execute_batch(&format!("PRAGMA user_version = {}", SCHEMA_VERSION + 1))
        .unwrap();
    drop(index);

    let reopened = open(folder.path());
    assert_eq!(reopened.file_count().unwrap(), 0);
    let version: i64 = reopened
        .connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap();
    assert_eq!(version, SCHEMA_VERSION);
}

#[test]
fn a_damaged_index_file_is_replaced() {
    let folder = tempfile::tempdir().unwrap();
    drop(filled(folder.path()));
    let file = folder.path().join(".auric").join(INDEX_FILE);
    std::fs::write(
        &file,
        b"this is not a database, it only has the name of one",
    )
    .unwrap();

    let reopened = open(folder.path());
    assert_eq!(reopened.file_count().unwrap(), 0);
    reopened.update(SUM, STAMP, &sum_record()).unwrap();
    assert_eq!(reopened.declarations_named("sum").unwrap().len(), 1);
}

#[test]
fn a_file_with_foreign_tables_is_replaced() {
    let folder = tempfile::tempdir().unwrap();
    let directory = folder.path().join(".auric");
    std::fs::create_dir_all(&directory).unwrap();
    let foreign = rusqlite::Connection::open(directory.join(INDEX_FILE)).unwrap();
    foreign
        .execute_batch(&format!(
            "CREATE TABLE other (id INTEGER); PRAGMA user_version = {SCHEMA_VERSION};"
        ))
        .unwrap();
    drop(foreign);
    assert_eq!(open(folder.path()).file_count().unwrap(), 0);
}

#[test]
fn the_index_file_stays_out_of_the_file_list_and_the_watcher() {
    let folder = tempfile::tempdir().unwrap();
    std::fs::write(folder.path().join("main.ts"), "export const one = 1;\n").unwrap();
    // Filled, so the write-ahead file is there as well.
    filled(folder.path());

    let listed = crate::commands::fs_commands::list_all_files_impl(folder.path()).unwrap();
    assert_eq!(listed.len(), 1, "{listed:?}");
    assert!(listed[0].ends_with("/main.ts"));

    let file = folder.path().join(".auric").join(INDEX_FILE);
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let path = format!("{}{suffix}", file.display());
        assert!(
            crate::commands::fs_utils::should_filter_watcher_path(&path),
            "{path}"
        );
    }
}

#[test]
fn a_link_has_a_row_for_each_file_it_leads_to() {
    let folder = tempfile::tempdir().unwrap();
    let index = filled(folder.path());
    let rows = index.links_of(MAIN).unwrap();
    let files = ["/workspace/kit/circle.go", "/workspace/kit/math.go"].map(str::to_string);
    index.set_targets(&rows, &files).unwrap();

    let stored = index.links_of(MAIN).unwrap();
    let targets: Vec<_> = stored
        .iter()
        .map(|row| row.link.target_file.as_deref())
        .collect();
    assert_eq!(targets, [Some(&*files[0]), Some(&*files[1])]);
    assert_eq!(stored[1].link, import("add", "sum", Some(&files[1])));
    assert_eq!(index.importers_of(&files[1]).unwrap().len(), 1);
    // Right in the folder, not below it and not next to it.
    assert_eq!(index.links_into("/workspace/kit").unwrap().len(), 2);
    assert!(index.links_into("/workspace").unwrap().is_empty());
    assert!(index.links_into("/workspace/ki").unwrap().is_empty());

    // Leading nowhere is one row without a target.
    index.set_targets(&stored, &[]).unwrap();
    let stored = index.links_of(MAIN).unwrap();
    assert_eq!(stored.len(), 1);
    assert_eq!(stored[0].link, import("add", "sum", None));
}

#[test]
fn a_changed_query_file_asks_for_a_new_schema_version() {
    let queries = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/code_index/queries");
    let mut files: Vec<_> = WalkDir::new(&queries)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file())
        .map(|entry| entry.into_path())
        .collect();
    files.sort();
    assert!(!files.is_empty(), "no query files in {queries:?}");
    let mut hasher = Sha256::new();
    for file in &files {
        let inside = file.strip_prefix(&queries).expect("a file of the folder");
        hasher.update(inside.to_string_lossy().replace('\\', "/").as_bytes());
        // Line ends differ between checkouts and are not part of a query.
        let text = std::fs::read_to_string(file).expect("a query file can be read");
        hasher.update(text.replace("\r\n", "\n").as_bytes());
    }
    let hash = format!("{:x}", hasher.finalize());
    assert_eq!(
        hash, QUERY_FILES_HASH,
        "A query file changed, so a file may be stored differently than before. \
         Unchanged source files are read again only when the index has another \
         version: raise SCHEMA_VERSION in symbol_index.rs if what is stored of a \
         file changes, then put this hash into QUERY_FILES_HASH."
    );
}

#[test]
fn a_write_waits_for_a_file_that_another_connection_holds_for_a_moment() {
    let folder = tempfile::tempdir().unwrap();
    let index = filled(folder.path());
    let other = rusqlite::Connection::open(&index.path).unwrap();
    other
        .execute_batch("BEGIN IMMEDIATE; UPDATE files SET size = size")
        .unwrap();
    let release = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        other.execute_batch("COMMIT").unwrap();
    });
    assert_eq!(index.update(SUM, STAMP, &sum_record()), Ok(()));
    release.join().unwrap();
}

#[test]
fn stamps_are_found_for_a_file_and_for_what_lies_below_a_folder() {
    let folder = tempfile::tempdir().unwrap();
    let index = open(folder.path());
    let record = FileRecord::default();
    let files = [
        "/workspace/src/sum.ts",
        "/workspace/src/sum.tsx",
        "/workspace/src/sum/index.ts",
        "/workspace/src/sum/deep/more.ts",
        "/workspace/src-old/sum.ts",
        "/workspace/src.ts",
    ];
    for file in files {
        index.update(file, STAMP, &record).unwrap();
    }
    let at = |path: &str| {
        let mut found: Vec<String> = index.stamps_at(path).unwrap().into_keys().collect();
        found.sort();
        found
    };
    assert_eq!(at("/workspace/src/sum.ts"), ["/workspace/src/sum.ts"]);
    assert_eq!(
        at("/workspace/src/sum"),
        [
            "/workspace/src/sum/deep/more.ts",
            "/workspace/src/sum/index.ts"
        ]
    );
    assert_eq!(at("/workspace/src").len(), 4);
    assert_eq!(at("/workspace").len(), files.len());
    assert!(at("/workspace/src/su").is_empty());
    assert_eq!(index.stamps().unwrap().len(), files.len());
}

/// A second instance of the app that is in the middle of a write holds the
/// file for a moment. Nothing is wrong with the file then.
#[test]
fn a_locked_index_file_is_reported_and_left_as_it_is() {
    let folder = tempfile::tempdir().unwrap();
    let index = filled(folder.path());
    let file = index.path.clone();
    drop(index);
    let other = rusqlite::Connection::open(&file).unwrap();
    other
        .execute_batch("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; UPDATE files SET size = 1;")
        .unwrap();
    let release = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        other
            .execute_batch("COMMIT; PRAGMA locking_mode=NORMAL; SELECT 1;")
            .unwrap();
    });
    // It opens once the other connection lets go, with what was in it.
    let opened = SymbolIndex::open_at(&file).expect("the file is waited for");
    release.join().unwrap();
    assert_eq!(opened.file_count().unwrap(), 2);
}
