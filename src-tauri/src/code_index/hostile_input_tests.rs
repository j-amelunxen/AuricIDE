//! Files nobody would write by hand, and files that change under the
//! scan.

use super::file_symbols::FileSymbols;
use super::languages::LanguageSpec;
use super::navigator::Navigator;
use super::test_sandbox::Sandbox;
use std::time::{Duration, Instant};

fn parsed_in(path: &str, text: &str) -> Duration {
    let spec = LanguageSpec::for_path(path).unwrap();
    let start = Instant::now();
    FileSymbols::parse(spec, text).unwrap();
    start.elapsed()
}

const ONE_OF_EACH: [&str; 7] = ["a.ts", "a.tsx", "a.js", "a.py", "a.rs", "a.go", "a.md"];

#[test]
fn deep_nesting_is_read_on_a_thread_with_a_small_stack() {
    let read = || {
        for path in ONE_OF_EACH {
            for (open, close) in [("(", ")"), ("[", "]"), ("{", "}"), ("a(", ")"), ("!", "")] {
                let text = format!("x = {}1{}\n", open.repeat(5000), close.repeat(5000));
                parsed_in(path, &text);
                parsed_in(path, &open.repeat(5000));
            }
        }
    };
    let thread = std::thread::Builder::new().stack_size(512 * 1024);
    thread.spawn(read).unwrap().join().expect("no overflow");
}

/// Cuts and garbles one real file per language in many places. Whatever the
/// text is, reading it must not panic: a panic ends the worker thread.
#[test]
fn garbled_source_never_panics() {
    let here = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let samples = [
        "src/code_index/navigator.rs",
        "src/code_index/fixtures/python/app/main.py",
        "src/code_index/fixtures/python/app/shapes/circle.py",
        "src/code_index/fixtures/go/shapes/circle.go",
        "src/code_index/fixtures/go/main.go",
        "../src/lib/tauri/codeNavigation.ts",
        "../src/app/components/ide/StatusBar.tsx",
        "../docs/development/backend.md",
    ];
    let mut seed = 42u64;
    let mut random = move |below: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % below.max(1) as u64) as usize
    };
    let noise = [
        "(", "}", "\"", "`", "/", "😀", "ä", "\\", "\r", "<", "::", ".", "\u{feff}", "\0", "#", "'",
    ];
    for sample in samples {
        let text = std::fs::read_to_string(here.join(sample)).unwrap();
        let text: String = text.chars().take(6000).collect();
        for _ in 0..60 {
            let mut chars: Vec<char> = text.chars().collect();
            for _ in 0..1 + random(12) {
                let at = random(chars.len());
                match random(3) {
                    0 => chars.truncate(at.max(1)),
                    1 => drop(chars.drain(at..(at + random(40)).min(chars.len()))),
                    _ => {
                        let added = noise[random(noise.len())];
                        chars.splice(at..at, added.chars());
                    }
                }
            }
            let garbled: String = chars.into_iter().collect();
            for offset in (0..garbled.encode_utf16().count()).step_by(97) {
                let navigator = Navigator::in_file();
                navigator.occurrences(sample, &garbled, offset).unwrap();
                navigator.atlas(sample, &garbled, offset).unwrap();
            }
        }
    }
}

/// 1 MiB is the largest file the index reads.
#[test]
#[ignore = "a measurement: 1 MiB on one line per language, slow in a debug build"]
fn a_minified_line_of_the_largest_size_is_read_in_a_few_seconds() {
    for (path, piece) in [
        ("a.js", "function a(b){return b.c+a(b)}var d=a(1);"),
        ("a.ts", "export const a:number=1;"),
        ("a.rs", "pub const A: u8 = 1;"),
        ("a.py", "a = b(1); "),
        ("a.go", "var A = 1;"),
        ("a.md", "`a` [b](c) "),
    ] {
        let text = piece.repeat(1024 * 1024 / piece.len());
        let took = parsed_in(path, &text);
        println!("{path}: 1 MiB of {piece:?} in {took:?}");
        assert!(took < Duration::from_secs(60), "{path}: {took:?}");
    }
}

/// Distinct names, as a generated constants file has them.
#[test]
fn a_file_of_exports_takes_time_in_proportion_to_its_size() {
    let mut slow = Vec::new();
    for (path, line) in [
        ("a.ts", "export const NAME_# = 1;\n"),
        ("a.rs", "pub const NAME_#: u8 = 1;\n"),
        ("a.py", "NAME_# = 1\n"),
        ("a.go", "var NAME_# = 1\n"),
    ] {
        let text = |count: usize| -> String {
            (0..count)
                .map(|n| line.replace('#', &n.to_string()))
                .collect()
        };
        let (small, large) = (
            parsed_in(path, &text(4_000)),
            parsed_in(path, &text(32_000)),
        );
        println!("{path}: 4,000 exports {small:?}, 32,000 exports {large:?}");
        // Eight times the text. 24 leaves room for a busy machine.
        if large > small * 24 {
            slow.push((path, small, large));
        }
    }
    assert!(slow.is_empty(), "{slow:?}");
}

/// Every `[](` starts a destination that runs to the end of the paragraph,
/// and every destination is kept as a text of its own.
#[test]
fn unclosed_links_do_not_take_memory_by_the_square() {
    let kept = |links: usize| -> usize {
        let spec = LanguageSpec::for_path("a.md").unwrap();
        let symbols = FileSymbols::parse(spec, &"[](".repeat(links)).unwrap();
        symbols
            .imports()
            .iter()
            .map(|import| import.source.len())
            .sum()
    };
    let (small, large) = (kept(1_000), kept(4_000));
    println!("links: 3 KB keep {small} bytes, 12 KB keep {large} bytes");
    assert!(large <= small * 8, "{small} then {large}");
}

#[test]
fn a_name_declared_ten_thousand_times_is_answered() {
    for (path, line) in [
        ("a.ts", "function same(): void;\n"),
        ("a.js", "var same = 1;\n"),
        ("a.rs", "    let same = same + 1;\n"),
        ("a.py", "same = 1\n"),
    ] {
        let body = line.repeat(10_000);
        let text = if path == "a.rs" {
            format!("fn f(same: u8) {{\n{body}}}\n")
        } else {
            body
        };
        let start = Instant::now();
        let navigator = Navigator::in_file();
        let at = text.rfind("same").unwrap();
        assert!(navigator.occurrences(path, &text, at).unwrap().is_some());
        navigator.usages(path, &text, at).unwrap();
        println!("{path}: 10,000 declarations in {:?}", start.elapsed());
        assert!(start.elapsed() < Duration::from_secs(20));
    }
}

/// `extends` may be a list, and the depth limit alone does not stop a list
/// that names its own file.
#[test]
fn a_config_that_extends_itself_several_times_is_read_in_no_time() {
    let project = Sandbox::with(&[
        ("a.ts", "import { b } from '@/b';\nb;\n"),
        (
            "tsconfig.json",
            r#"{"extends":["./tsconfig.json","./tsconfig.json","./tsconfig.json","./tsconfig.json"]}"#,
        ),
    ]);
    let start = Instant::now();
    project.scanned();
    let took = start.elapsed();
    println!("extends, 4 times itself: {took:?}");
    assert!(took < Duration::from_secs(1), "{took:?}");
}

#[test]
fn a_file_that_stops_being_text_leaves_the_index() {
    let project = Sandbox::with(&[("a.ts", "export const old = 1;\n"), ("b.ts", "old;\n")]);
    let indexer = project.scanned();
    project.write_bytes("a.ts", b"\xff\xfe\x00e\x00x\x00p\x00o\x00r\x00t");
    indexer.apply_changes(&[project.path("a.ts")]);
    indexer.scan();
    assert!(indexer
        .project()
        .index()
        .declarations_named("old")
        .unwrap()
        .is_empty());
}

#[test]
fn a_file_that_is_no_text_is_not_read_again_by_every_scan() {
    let project = Sandbox::with(&[("b.ts", "export const b = 1;\n")]);
    project.write_bytes("latin.py", b"# caf\xe9\nx = 1\n");
    let indexer = project.scanned();
    assert_eq!(indexer.scan().parsed, 0);
}

#[test]
fn a_byte_order_mark_and_windows_line_ends_do_not_move_a_place() {
    let project = Sandbox::with(&[
        (
            "a.ts",
            "\u{feff}export const sum = 1;\r\nexport const two = 2;\r\n",
        ),
        (
            "b.ts",
            "import { sum, two } from './a';\r\n\r\nsum; two;\r\n",
        ),
    ]);
    let indexer = project.scanned();
    assert_eq!(
        project.declarations(&indexer, "b.ts", "two;", "two"),
        ["a.ts:2:14"]
    );
    assert_eq!(project.usages(&indexer, "a.ts", "two", "two"), ["b.ts:3:6"]);
    // The mark is a character of the text the editor gets, too.
    assert_eq!(
        project.declarations(&indexer, "b.ts", "sum;", "sum"),
        ["a.ts:1:15"]
    );
}

#[test]
fn paths_with_spaces_and_other_scripts_work() {
    let project = Sandbox::with(&[
        ("src/my files/größe.ts", "export const sum = 1;\n"),
        (
            "src/日本/b.ts",
            "import { sum } from '../my files/größe';\nsum;\n",
        ),
    ]);
    let indexer = project.scanned();
    let found = project.usages(&indexer, "src/my files/größe.ts", "sum", "sum");
    assert_eq!(found, ["src/日本/b.ts:2:1"]);
}

#[test]
fn files_that_vanish_and_change_during_the_scan_do_not_stop_it() {
    let project = Sandbox::with(&[]);
    for n in 0..600 {
        project.write(
            &format!("src/f{n}.ts"),
            &format!("export const v{n} = {n};\n"),
        );
    }
    let indexer = project.indexer();
    std::thread::scope(|scope| {
        scope.spawn(|| {
            for n in 0..300 {
                let _ = std::fs::remove_file(project.path(&format!("src/f{n}.ts")));
                project.write(
                    &format!("src/f{}.ts", n + 300),
                    "export const changed = 1;\n",
                );
            }
        });
        indexer.scan();
    });
    indexer.scan();
    let index = indexer.project().index();
    assert_eq!(index.file_count().unwrap(), 300);
    assert_eq!(index.declarations_named("changed").unwrap().len(), 300);
}

/// On a disk that does not tell upper from lower case the old name still
/// answers when the watcher asks about it.
#[test]
fn a_file_renamed_in_letter_case_only_is_listed_once() {
    let project = Sandbox::with(&[
        ("Button.ts", "export const press = 1;\n"),
        ("main.ts", "import { press } from './button';\npress;\n"),
    ]);
    let indexer = project.scanned();
    std::fs::rename(project.path("Button.ts"), project.path("button.ts")).unwrap();
    indexer.apply_changes(&[project.path("Button.ts"), project.path("button.ts")]);
    let found = indexer
        .project()
        .index()
        .declarations_named("press")
        .unwrap();
    let paths: Vec<&str> = found.iter().map(|found| found.path.as_str()).collect();
    assert_eq!(paths, [project.path("button.ts")]);
}

#[test]
fn a_file_that_takes_the_place_of_a_folder_index_is_led_to() {
    let project = Sandbox::with(&[
        ("sum/index.ts", "export const sum = 1;\n"),
        ("main.ts", "import { sum } from './sum';\nsum;\n"),
    ]);
    let indexer = project.scanned();
    project.write("sum.ts", "export const sum = 2;\n");
    indexer.apply_changes(&[project.path("sum.ts")]);
    assert_eq!(
        project.usages(&indexer, "sum.ts", "sum", "sum"),
        ["main.ts:2:1"]
    );
}

/// Needs a full disk: `SMALL_DISK` is a mounted volume of a few MB.
#[test]
#[ignore = "a tool: needs SMALL_DISK, a mounted volume of a few MB"]
fn a_full_disk_ends_the_scan_without_a_panic() {
    let root = std::path::PathBuf::from(std::env::var("SMALL_DISK").unwrap()).join("project");
    std::fs::create_dir_all(&root).unwrap();
    for n in 0..150 {
        let text: String = (0..20)
            .map(|i| format!("export const v{n}_{i} = {i};\n"))
            .collect();
        std::fs::write(root.join(format!("f{n}.ts")), text).unwrap();
    }
    let indexer = super::indexer::Indexer::open(&root, |_| {});
    println!("full disk: open ok {}", indexer.is_ok());
    let indexer = indexer.unwrap();
    // Fills what is left.
    let mut size = 1024 * 1024;
    let mut filler = Vec::new();
    while size >= 512 {
        let path = root.join(format!("filler{}", filler.len()));
        if std::fs::write(&path, vec![1u8; size]).is_err() {
            size /= 2;
        }
        filler.push(path);
    }
    println!("full disk: {:?}, {:?}", indexer.scan(), indexer.status());
    println!(
        "QA full disk: {:?} files in the index",
        indexer.project().index().file_count()
    );
    for path in filler {
        let _ = std::fs::remove_file(path);
    }
    println!("with room again: {:?}", indexer.scan());
    println!(
        "QA with room again: {:?} files",
        indexer.project().index().file_count()
    );
}

/// Marks that nothing closes made the Markdown reader search one long line
/// to its end again for every one of them.
#[test]
fn marks_that_nothing_closes_are_read_in_one_pass() {
    let mut runs = String::new();
    let mut length = 1;
    while runs.len() < 4 << 20 {
        runs.push_str(&"`".repeat(length));
        runs.push('a');
        length += 1;
    }
    for (what, text) in [
        ("backtick runs of every length", runs),
        ("angle brackets that stay open", "[](<".repeat(1 << 16)),
    ] {
        let took = parsed_in("a.md", &text);
        println!("{what}, {} KiB: {took:?}", text.len() >> 10);
        assert!(took < Duration::from_secs(5), "{what}: {took:?}");
    }
}
