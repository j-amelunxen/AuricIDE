use super::{FileRole, LanguageSpec};

fn language_of(path: &str) -> Option<&'static str> {
    LanguageSpec::for_path(path).map(|spec| spec.name)
}

#[test]
fn a_file_gets_its_language_from_the_extension() {
    assert_eq!(language_of("/workspace/src/sum.ts"), Some("typescript"));
    assert_eq!(language_of("/workspace/src/View.tsx"), Some("tsx"));
    assert_eq!(language_of("/workspace/src/sum.js"), Some("javascript"));
    assert_eq!(language_of("/workspace/config.mjs"), Some("javascript"));
    assert_eq!(language_of("/workspace/config.cjs"), Some("javascript"));
    assert_eq!(language_of("/workspace/src/View.jsx"), Some("jsx"));
    assert_eq!(language_of("/workspace/app/main.py"), Some("python"));
    assert_eq!(language_of("/workspace/app/main.pyi"), Some("python"));
    assert_eq!(language_of("/workspace/src/lib.rs"), Some("rust"));
    assert_eq!(language_of("/workspace/cmd/main.go"), Some("go"));
}

#[test]
fn the_extension_is_matched_without_regard_to_case() {
    assert_eq!(language_of("/workspace/src/View.TSX"), Some("tsx"));
}

#[test]
fn other_file_types_have_no_language() {
    assert_eq!(language_of("/workspace/notes.txt"), None);
    assert_eq!(language_of("/workspace/Makefile"), None);
    assert_eq!(language_of("/workspace/types.d.tsbuildinfo"), None);
}

#[test]
fn every_extension_is_listed_once() {
    let mut extensions = LanguageSpec::navigable_extensions();
    extensions.sort_unstable();
    assert_eq!(
        extensions,
        ["cjs", "cts", "go", "js", "jsx", "mjs", "mts", "py", "pyi", "rs", "ts", "tsx"]
    );
}

#[test]
fn module_and_commonjs_typescript_files_are_typescript() {
    assert_eq!(
        language_of("/workspace/vitest.config.mts"),
        Some("typescript")
    );
    assert_eq!(language_of("/workspace/legacy.cts"), Some("typescript"));
}

#[test]
fn a_document_is_indexed_and_is_no_code() {
    let name_of = |found: Option<&LanguageSpec>| found.map(|spec| spec.name);
    for path in ["/workspace/notes.md", "/docs/Page.MDX", "/a/b.markdown"] {
        assert_eq!(language_of(path), Some("markdown"), "{path}");
        let as_document = LanguageSpec::of_role(path, FileRole::Document);
        assert_eq!(name_of(as_document), Some("markdown"), "{path}");
        assert!(
            LanguageSpec::of_role(path, FileRole::Code).is_none(),
            "{path}"
        );
    }
    let code = "/workspace/src/sum.ts";
    let as_code = LanguageSpec::of_role(code, FileRole::Code);
    assert_eq!(name_of(as_code), Some("typescript"));
    assert!(LanguageSpec::of_role(code, FileRole::Document).is_none());
}

#[test]
fn a_document_brings_its_own_reader_and_no_queries() {
    let markdown = LanguageSpec::for_path("notes.md").unwrap();
    assert_eq!(markdown.role(), FileRole::Document);
    assert!(markdown.own_reader().is_some());
    assert!(markdown.declarations().is_err());
    assert!(markdown.imports().is_err());
    assert!(code_languages().all(|spec| spec.own_reader().is_none()));
}

fn code_languages() -> impl Iterator<Item = &'static LanguageSpec> {
    let all = LanguageSpec::all().iter();
    all.filter(|spec| spec.role() == FileRole::Code)
}

#[test]
fn every_imports_query_compiles_for_its_grammar() {
    for spec in code_languages() {
        if let Err(error) = spec.imports() {
            panic!("{error}");
        }
    }
}

#[test]
fn every_declarations_query_compiles_for_its_grammar() {
    for spec in code_languages() {
        if let Err(error) = spec.declarations() {
            panic!("{error}");
        }
    }
}

#[test]
fn every_language_marks_names_and_scopes() {
    for spec in code_languages() {
        let query = spec.declarations().expect("query compiles");
        assert!(
            query.marks_names_and_scopes(),
            "{} has no reference, declaration or scope capture",
            spec.name
        );
    }
}

#[test]
fn typescript_and_javascript_are_one_family_and_every_other_language_its_own() {
    let related = |a: &str, b: &str| LanguageSpec::for_path(a).unwrap().is_family_of(b);
    assert!(related("a.ts", "b.jsx"));
    assert!(related("a.mjs", "b.tsx"));
    assert!(related("a.py", "b.pyi"));
    assert!(related("a.rs", "b.rs"));
    assert!(related("a.go", "b.go"));
    for (a, b) in [
        ("a.ts", "b.rs"),
        ("a.py", "b.ts"),
        ("a.go", "b.py"),
        ("a.rs", "b.go"),
    ] {
        assert!(!related(a, b), "{a} and {b}");
    }
}

#[test]
fn a_document_is_of_no_family() {
    let related = |a: &str, b: &str| LanguageSpec::for_path(a).unwrap().is_family_of(b);
    assert!(!related("a.md", "b.md"));
    assert!(!related("a.ts", "b.md"));
    assert!(!related("a.md", "b.ts"));
    assert!(!related("a.ts", "notes.txt"));
}
