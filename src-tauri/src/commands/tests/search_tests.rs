use crate::commands::fs_utils::search_in_files_impl;
use std::fs;
use tempfile::TempDir;

fn search_dir(files: &[(&str, &str)]) -> TempDir {
    let dir = TempDir::new().unwrap();
    for (name, content) in files {
        let path = dir.path().join(name);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, content).unwrap();
    }
    dir
}

#[test]
fn search_finds_a_match_with_one_based_line_and_column() {
    let dir = search_dir(&[("note.md", "first line\nsecond needle line\n")]);
    let results = search_in_files_impl(dir.path().to_str().unwrap(), "needle", true, 500).unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].line, 2);
    assert_eq!(results[0].column, 8);
    assert_eq!(results[0].line_text, "second needle line");
}

#[test]
fn search_collects_matches_across_multiple_files() {
    let dir = search_dir(&[("a.md", "hit here"), ("b.md", "and hit here too")]);
    let results = search_in_files_impl(dir.path().to_str().unwrap(), "hit", true, 500).unwrap();
    let paths: Vec<&str> = results.iter().map(|r| r.path.as_str()).collect();
    assert_eq!(results.len(), 2);
    assert!(paths.iter().any(|p| p.ends_with("a.md")));
    assert!(paths.iter().any(|p| p.ends_with("b.md")));
}

#[test]
fn search_is_case_insensitive_by_default() {
    let dir = search_dir(&[("a.md", "Needle here")]);
    let results = search_in_files_impl(dir.path().to_str().unwrap(), "needle", false, 500).unwrap();
    assert_eq!(results.len(), 1);
}

#[test]
fn search_case_sensitive_excludes_different_casing() {
    let dir = search_dir(&[("a.md", "Needle here")]);
    let results = search_in_files_impl(dir.path().to_str().unwrap(), "needle", true, 500).unwrap();
    assert!(results.is_empty());
}

#[test]
fn search_skips_git_and_node_modules_directories() {
    let dir = search_dir(&[
        (".git/config", "needle"),
        ("node_modules/pkg/index.js", "needle"),
        ("src/real.md", "needle"),
    ]);
    let results = search_in_files_impl(dir.path().to_str().unwrap(), "needle", true, 500).unwrap();
    assert_eq!(results.len(), 1);
    assert!(results[0].path.ends_with("real.md"));
}

#[test]
fn search_returns_empty_for_an_empty_query() {
    let dir = search_dir(&[("a.md", "anything")]);
    let results = search_in_files_impl(dir.path().to_str().unwrap(), "", true, 500).unwrap();
    assert!(results.is_empty());
}

#[test]
fn search_stops_at_max_results() {
    let files: Vec<(String, String)> = (0..10)
        .map(|i| (format!("f{i}.md"), "needle".to_string()))
        .collect();
    let file_refs: Vec<(&str, &str)> = files
        .iter()
        .map(|(n, c)| (n.as_str(), c.as_str()))
        .collect();
    let dir = search_dir(&file_refs);
    let results = search_in_files_impl(dir.path().to_str().unwrap(), "needle", true, 3).unwrap();
    assert_eq!(results.len(), 3);
}

#[test]
fn search_errors_on_a_root_that_is_not_a_directory() {
    let dir = TempDir::new().unwrap();
    let missing = dir.path().join("nope");
    let err = search_in_files_impl(missing.to_str().unwrap(), "needle", true, 500).unwrap_err();
    assert!(err.contains("Invalid root path"));
}

#[test]
fn search_skips_binary_oversized_and_generated_build_files() {
    let dir = TempDir::new().unwrap();
    fs::create_dir_all(dir.path().join("src")).unwrap();
    fs::create_dir_all(dir.path().join("dist")).unwrap();
    fs::create_dir_all(dir.path().join(".next")).unwrap();
    fs::write(dir.path().join("src/keep.ts"), "const x = 'needle';\n").unwrap();
    fs::write(dir.path().join("src/bin.dat"), b"abc\0\0\0needle\n").unwrap();
    // 10 MiB + 64 bytes file with needle at the end
    let mut big = vec![b'a'; 10 * 1024 * 1024];
    big.extend_from_slice(b"\nneedle\n");
    fs::write(dir.path().join("src/huge.log"), &big).unwrap();
    fs::write(dir.path().join("dist/bundle.js"), "needle\n").unwrap();
    fs::write(dir.path().join(".next/chunk.js"), "needle\n").unwrap();

    let results = search_in_files_impl(dir.path().to_str().unwrap(), "needle", true, 500).unwrap();
    assert_eq!(results.len(), 1, "unexpected matches: {results:?}");
    assert!(results[0].path.ends_with("keep.ts"));
}

#[test]
fn bench_search_and_watcher_filter() {
    use crate::commands::fs_utils::should_filter_watcher_path;
    let dir = TempDir::new().unwrap();
    fs::create_dir_all(dir.path().join("src")).unwrap();
    fs::create_dir_all(dir.path().join("dist")).unwrap();
    for i in 0..80 {
        let body = "alpha beta gamma\n".repeat(400) + if i % 10 == 0 { "needle\n" } else { "" };
        fs::write(dir.path().join(format!("src/f{i}.ts")), body).unwrap();
    }
    let big = vec![b'x'; 11 * 1024 * 1024];
    fs::write(dir.path().join("dist/huge.js"), &big).unwrap();

    let t0 = std::time::Instant::now();
    let res = search_in_files_impl(dir.path().to_str().unwrap(), "needle", true, 500).unwrap();
    let search_us = t0.elapsed().as_micros();
    assert_eq!(res.len(), 8);

    let t1 = std::time::Instant::now();
    let mut filtered = 0usize;
    for i in 0..50_000 {
        let p = if i % 3 == 0 {
            "/proj/.auric/state.json"
        } else if i % 3 == 1 {
            "/proj/.auric/project.db-wal"
        } else {
            "/proj/src/app/page.tsx"
        };
        if should_filter_watcher_path(p) {
            filtered += 1;
        }
    }
    let watcher_us = t1.elapsed().as_micros();
    let _ = (search_us, watcher_us);
    assert_eq!(filtered, 16_667);
}
