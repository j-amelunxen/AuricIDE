//! Timings on this repository itself, with the index file in a temporary
//! folder. A measurement, not a check, so it is left out of the suite:
//!
//! ```bash
//! cargo test --release --lib code_index::navigator::measurements -- --ignored --nocapture
//! ```

use super::{links_of, AcrossFiles, Navigator, SourceText};
use crate::code_index::indexer::Indexer;
use crate::code_index::languages::{FileRole, LanguageSpec};
use crate::code_index::symbol_index::SymbolIndex;
use crate::code_index::test_project::offset_of;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::time::{Duration, Instant};

const COMPONENT: &str = "src/app/components/ui/AuricIcon.tsx";
/// A type most of the Rust backend uses, and where the Rust code lies.
const RUST_TYPE: &str = "AgentInfo";
const RUST_SOURCES: &str = "src-tauri/src";
const RUNS: usize = 15;

fn timed<T>(work: impl FnOnce() -> T) -> (T, Duration) {
    let start = Instant::now();
    let value = work();
    (value, start.elapsed())
}

fn ms(time: Duration) -> f64 {
    time.as_secs_f64() * 1000.0
}

/// The first run, which finds nothing warm, and the median of the rest.
fn first_and_median(mut work: impl FnMut()) -> (f64, f64) {
    let ((), first) = timed(&mut work);
    let mut rest: Vec<Duration> = (0..RUNS).map(|_| timed(&mut work).1).collect();
    rest.sort();
    (ms(first), ms(rest[RUNS / 2]))
}

#[test]
#[ignore = "a measurement of this repository, not a check"]
fn this_repository() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let folder = tempfile::tempdir().unwrap();
    let file = folder.path().join("code-index.db");
    let index = SymbolIndex::open_at(&file).unwrap();
    let indexer = Indexer::open_with(root, index, |_| {}).unwrap();

    scans(&indexer, &file);
    let component = root.join(COMPONENT).to_string_lossy().into_owned();
    let largest = questions(&indexer, root, &component);
    let rust_type = rust_questions(&indexer, root);
    largest_rust_file(&indexer, root);
    atlas_of(
        &indexer,
        root,
        &component,
        "function AuricIcon(",
        "AuricIcon",
    );
    atlas_of(
        &indexer,
        root,
        &rust_type,
        &format!("struct {RUST_TYPE}"),
        RUST_TYPE,
    );
    updates(&indexer, root, &file, &[component, largest]);
}

fn scans(indexer: &Indexer, file: &Path) {
    let (summary, first) = timed(|| indexer.scan());
    println!(
        "first scan: {:.2} s for {} files",
        first.as_secs_f64(),
        summary.files
    );
    let (again, second) = timed(|| indexer.scan());
    println!(
        "scan with nothing changed: {:.0} ms, {} files read",
        ms(second),
        again.parsed
    );
    let stamps = indexer.project().index().stamps().unwrap();
    let mut by_language: BTreeMap<&str, usize> = BTreeMap::new();
    for path in stamps.keys() {
        let spec = LanguageSpec::for_path(path).unwrap();
        let family = match (spec.role(), spec.name) {
            (FileRole::Document, _) => "Documents",
            (_, "python") => "Python",
            (_, "rust") => "Rust",
            (_, "go") => "Go",
            _ => "TypeScript and JavaScript",
        };
        *by_language.entry(family).or_default() += 1;
    }
    println!("files by language: {by_language:?}");
    let size: u64 = ["", "-wal"]
        .iter()
        .filter_map(|suffix| std::fs::metadata(format!("{}{suffix}", file.display())).ok())
        .map(|found| found.len())
        .sum();
    println!("index file: {:.1} MB", size as f64 / 1_048_576.0);
}

/// Asks for the uses and the declaration of the component, and for a
/// declaration in the largest file, whose path it returns.
fn questions(indexer: &Indexer, root: &Path, path: &str) -> String {
    let project = indexer.project();
    let navigator = Navigator::in_project(project);
    let text = std::fs::read_to_string(path).unwrap();
    let offset = offset_of(&text, "function AuricIcon(", "AuricIcon");

    let usages = navigator.usages(path, &text, offset).unwrap().locations;
    let open = SourceText::read(path, &text).unwrap().unwrap();
    let across = AcrossFiles {
        project,
        file: &open,
    };
    let found = across.symbol_of(open.binding_at(offset).unwrap());
    let symbol = found.unwrap().unwrap();
    let users = across.users_of(&symbol).unwrap().0.by_file;
    let (cold, warm) = first_and_median(|| {
        navigator.usages(path, &text, offset).unwrap();
    });
    println!(
        "usages of AuricIcon: {} places, {} files read; first {cold:.0} ms, median {warm:.0} ms",
        usages.len(),
        users.len()
    );

    let user = usages.last().expect("a use in another file");
    let user_text = std::fs::read_to_string(&user.path).unwrap();
    let use_offset = offset_of(&user_text, &user.line_text, "AuricIcon");
    let found = navigator
        .declarations(&user.path, &user_text, use_offset)
        .unwrap();
    assert_eq!(found[0].path, path);
    let (cold, warm) = first_and_median(|| {
        navigator
            .declarations(&user.path, &user_text, use_offset)
            .unwrap();
    });
    println!(
        "declaration from a use in {} ({} lines): first {cold:.1} ms, median {warm:.1} ms",
        user.path.trim_start_matches(&*root.to_string_lossy()),
        user_text.lines().count()
    );

    let stamps = project.index().stamps().unwrap();
    let (largest, _) = stamps
        .into_iter()
        .filter(|(path, _)| LanguageSpec::of_role(path, FileRole::Code).is_some())
        .max_by_key(|(_, stamp)| stamp.size)
        .unwrap();
    let large_text = std::fs::read_to_string(&largest).unwrap();
    let last_name = large_text
        .rfind("expect")
        .expect("the largest file is a test");
    let (cold, warm) = first_and_median(|| {
        navigator
            .declarations(&largest, &large_text, last_name)
            .unwrap();
    });
    println!(
        "declaration in the largest file ({} lines): first {cold:.1} ms, median {warm:.1} ms",
        large_text.lines().count()
    );
    largest
}

/// Asks for the Atlas of a name from its declaration.
fn atlas_of(indexer: &Indexer, root: &Path, path: &str, snippet: &str, name: &str) {
    let navigator = Navigator::in_project(indexer.project());
    let text = std::fs::read_to_string(path).unwrap();
    let offset = offset_of(&text, snippet, name);
    let view = navigator.atlas(path, &text, offset).unwrap().unwrap();
    let (cold, warm) = first_and_median(|| {
        navigator.atlas(path, &text, offset).unwrap();
    });
    let inside = |path: &str| {
        path.trim_start_matches(&*root.to_string_lossy())
            .to_string()
    };
    let places: usize = view.used_by.iter().map(|file| file.locations.len()).sum();
    let documents: Vec<String> = view
        .mentions
        .iter()
        .map(|file| inside(&file.path))
        .collect();
    println!(
        "atlas of {name} ({}): {places} places in {} using files, {} documents; \
         first {cold:.0} ms, median {warm:.0} ms; first documents: {:?}",
        view.symbol.kind,
        view.used_by.len(),
        documents.len(),
        documents.iter().take(2).collect::<Vec<_>>()
    );
}

/// Asks for the uses of a Rust type from its declaration, and for the
/// declaration from its last use in another file. Returns the declaring file.
fn rust_questions(indexer: &Indexer, root: &Path) -> String {
    let project = indexer.project();
    let navigator = Navigator::in_project(project);
    let sources = root.join(RUST_SOURCES).to_string_lossy().into_owned();
    let stamps = project.index().stamps().unwrap();
    let rust_files = stamps
        .keys()
        .filter(|path| path.starts_with(&sources) && path.ends_with(".rs"));
    println!("Rust files under {RUST_SOURCES}: {}", rust_files.count());

    let declared = project.index().declarations_named(RUST_TYPE).unwrap();
    let declared = declared
        .into_iter()
        .find(|found| found.declaration.kind == "struct" && found.path.starts_with(&sources))
        .expect("the type is declared in the Rust sources");
    let path = declared.path;
    let text = std::fs::read_to_string(&path).unwrap();
    let offset = offset_of(&text, &format!("struct {RUST_TYPE}"), RUST_TYPE);
    let usages = navigator.usages(&path, &text, offset).unwrap().locations;
    let files: BTreeSet<&str> = usages.iter().map(|used| used.path.as_str()).collect();
    let (cold, warm) = first_and_median(|| {
        navigator.usages(&path, &text, offset).unwrap();
    });
    println!(
        "usages of {RUST_TYPE}: {} places in {} files; first {cold:.0} ms, median {warm:.0} ms",
        usages.len(),
        files.len()
    );

    let user = usages
        .iter()
        .rfind(|used| used.path != path)
        .expect("a use in another file");
    let user_text = std::fs::read_to_string(&user.path).unwrap();
    let use_offset = offset_of(&user_text, &user.line_text, RUST_TYPE);
    let found = navigator
        .declarations(&user.path, &user_text, use_offset)
        .unwrap();
    assert_eq!(
        (found[0].path.as_str(), found[0].line),
        (&*path, declared.declaration.line)
    );
    let (cold, warm) = first_and_median(|| {
        navigator
            .declarations(&user.path, &user_text, use_offset)
            .unwrap();
    });
    println!(
        "declaration of {RUST_TYPE} from a use in {} ({} lines): first {cold:.1} ms, median {warm:.1} ms",
        user.path.trim_start_matches(&*root.to_string_lossy()),
        user_text.lines().count()
    );
    path
}

/// Asks for the uses of the first item of the largest Rust file with that
/// file as the open one, which is when every link of a large file is looked
/// up for one answer.
fn largest_rust_file(indexer: &Indexer, root: &Path) {
    let project = indexer.project();
    let navigator = Navigator::in_project(project);
    let sources = root.join(RUST_SOURCES).to_string_lossy().into_owned();
    let stamps = project.index().stamps().unwrap();
    let (path, _) = stamps
        .into_iter()
        .filter(|(path, _)| path.starts_with(&sources) && path.ends_with(".rs"))
        .max_by_key(|(_, stamp)| stamp.size)
        .unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    let open = SourceText::read(&path, &text).unwrap().unwrap();
    let items = open.symbols().top_level().iter();
    let item = items
        .filter(|declared| declared.kind != "import")
        .find(|declared| {
            let offset = text[..declared.range.start].encode_utf16().count();
            let found = navigator.usages(&path, &text, offset).unwrap();
            !found.locations.is_empty()
        })
        .expect("an item that is used");
    let offset = text[..item.range.start].encode_utf16().count();
    let usages = navigator.usages(&path, &text, offset).unwrap().locations;
    let (cold, warm) = first_and_median(|| {
        navigator.usages(&path, &text, offset).unwrap();
    });
    let across = AcrossFiles {
        project,
        file: &open,
    };
    let rows = || {
        let targets = |source: &str| across.targets_of(source);
        links_of(&path, &text, open.symbols(), targets).len()
    };
    let (_, links) = first_and_median(|| {
        rows();
    });
    println!(
        "links of that file made from its text: {} rows, median {links:.2} ms",
        rows()
    );
    println!(
        "usages of {} from the largest Rust file, {} ({} lines, {} members behind a path): \
         {} places; first {cold:.1} ms, median {warm:.1} ms",
        &text[item.range.clone()],
        path.trim_start_matches(&*root.to_string_lossy()),
        text.lines().count(),
        open.symbols()
            .members()
            .iter()
            .filter(|member| member.path.is_some())
            .count(),
        usages.len()
    );
}

/// An update is measured without touching the repository: the index is told
/// the file had another size, so it reads it again.
fn updates(indexer: &Indexer, root: &Path, file: &Path, changed: &[String]) {
    for changed in changed {
        let lines = std::fs::read_to_string(changed).unwrap().lines().count();
        let mut runs: Vec<Duration> = (0..RUNS)
            .map(|_| {
                let raw = rusqlite::Connection::open(file).unwrap();
                raw.execute("UPDATE files SET size = 0 WHERE path = ?1", [changed])
                    .unwrap();
                drop(raw);
                timed(|| indexer.apply_changes(std::slice::from_ref(changed))).1
            })
            .collect();
        runs.sort();
        println!(
            "update after one changed file, {} ({lines} lines): median {:.1} ms, slowest {:.1} ms",
            changed.trim_start_matches(&*root.to_string_lossy()),
            ms(runs[RUNS / 2]),
            ms(runs[RUNS - 1])
        );
    }
}
