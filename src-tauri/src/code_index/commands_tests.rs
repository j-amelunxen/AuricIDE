//! The commands answer the shared examples exactly. The TypeScript wrappers
//! are tested against the same file, so a field that is renamed on one side
//! fails on that side.

use super::{atlas, code_languages, code_occurrences, declarations, usages};
use crate::code_index::answers::{AtlasView, CodeLocation, Usages};
use crate::code_index::index_status::{IndexState, IndexStatus};
use crate::code_index::open_projects::tests::{ready, wait_for, FILES};
use crate::code_index::open_projects::CodeIndexState;
use crate::code_index::test_project::{offset_of, TestProject};
use serde::Deserialize;
use serde_json::Value;

const FIXTURES: &str = include_str!("../../../src/lib/codeNavigation/contract.fixtures.json");

#[derive(Deserialize)]
struct Fixtures {
    source: Source,
    code_occurrences: Vec<Example>,
    code_declarations: Vec<Example>,
    code_usages: Vec<Example>,
    code_index_status: Vec<Value>,
    candidate_location: Value,
    code_atlas: Vec<AtlasExample>,
    truncated_usages: Value,
}

/// Only the answer is read. The request of an Atlas example shows the shape
/// of a call and belongs to no source text.
#[derive(Deserialize)]
struct AtlasExample {
    result: Value,
}

#[derive(Deserialize)]
struct Source {
    path: String,
    text: String,
}

#[derive(Deserialize)]
struct Example {
    offset: usize,
    result: Value,
}

fn fixtures() -> Fixtures {
    serde_json::from_str(FIXTURES).expect("contract.fixtures.json has the expected shape")
}

fn answer<T: serde::Serialize>(
    command: impl std::future::Future<Output = Result<T, String>>,
) -> Value {
    let result = tauri::async_runtime::block_on(command).expect("the command succeeds");
    serde_json::to_value(result).expect("the answer serialises")
}

#[test]
fn code_occurrences_answers_the_shared_examples() {
    let Fixtures {
        source,
        code_occurrences: examples,
        ..
    } = fixtures();
    assert!(!examples.is_empty());
    for example in examples {
        let found = answer(code_occurrences(
            source.path.clone(),
            source.text.clone(),
            example.offset,
        ));
        assert_eq!(found, example.result, "offset {}", example.offset);
    }
}

#[test]
fn code_declarations_answers_the_shared_examples() {
    let Fixtures {
        source,
        code_declarations: examples,
        ..
    } = fixtures();
    assert!(!examples.is_empty());
    for example in examples {
        let found = answer(declarations(
            None,
            source.path.clone(),
            source.text.clone(),
            example.offset,
        ));
        assert_eq!(found, example.result, "offset {}", example.offset);
    }
}

#[test]
fn code_usages_answers_the_shared_examples() {
    let Fixtures {
        source,
        code_usages: examples,
        ..
    } = fixtures();
    assert!(!examples.is_empty());
    // A project root whose index nobody opened: the answer stays in the file.
    let state = CodeIndexState::default();
    for example in examples {
        let found = answer(usages(
            state.project(Some("/workspace")),
            source.path.clone(),
            source.text.clone(),
            example.offset,
        ));
        assert_eq!(found, example.result, "offset {}", example.offset);
    }
}

#[test]
fn an_unsupported_file_type_is_an_empty_answer() {
    let path = "/workspace/notes.md".to_string();
    let text = "total total".to_string();
    assert_eq!(
        answer(code_occurrences(path.clone(), text.clone(), 2)),
        Value::Null
    );
    assert_eq!(
        answer(declarations(None, path.clone(), text.clone(), 2)),
        serde_json::json!([])
    );
    assert_eq!(
        answer(usages(None, path, text, 2)),
        serde_json::json!({ "locations": [] })
    );
}

#[test]
fn code_languages_lists_the_extensions() {
    let mut extensions = code_languages();
    extensions.sort_unstable();
    assert_eq!(
        extensions,
        ["cjs", "cts", "go", "js", "jsx", "mjs", "mts", "py", "pyi", "rs", "ts", "tsx"]
    );
}

#[test]
fn the_status_examples_pass_through_the_status_type_unchanged() {
    let examples = fixtures().code_index_status;
    let states: Vec<IndexState> = examples
        .iter()
        .map(|example| {
            let status: IndexStatus = serde_json::from_value(example.clone()).expect("a status");
            assert_eq!(serde_json::to_value(&status).unwrap(), *example);
            status.state
        })
        .collect();
    assert_eq!(
        states,
        [IndexState::Idle, IndexState::Scanning, IndexState::Ready]
    );
    assert_eq!(
        serde_json::to_value(IndexStatus::idle("/workspace")).unwrap(),
        examples[0]
    );
}

#[test]
fn the_candidate_example_passes_through_the_location_type_unchanged() {
    let example = fixtures().candidate_location;
    let location: CodeLocation = serde_json::from_value(example.clone()).expect("a location");
    assert!(location.candidate);
    assert_eq!(serde_json::to_value(&location).unwrap(), example);

    // A location that was resolved has no `candidate` key at all.
    let resolved = CodeLocation {
        candidate: false,
        ..location
    };
    let json = serde_json::to_value(&resolved).unwrap();
    assert!(json.get("candidate").is_none());
    assert_eq!(
        serde_json::from_value::<CodeLocation>(json).unwrap(),
        resolved
    );
}

#[test]
fn an_open_project_answers_across_files_and_takes_in_watcher_batches() {
    let project = TestProject::copy();
    let root = project.root.to_string_lossy().into_owned();
    let state = CodeIndexState::default();
    state.open(&root, |_| {}).unwrap();
    wait_for(&state, &root, |status| *status == ready(&root, FILES));

    let main = project.path("src/main.ts");
    let text = project.read("src/main.ts");
    let ask = |snippet: &str, word: &str| {
        let offset = offset_of(&text, snippet, word);
        let found = declarations(
            state.project(Some(&root)),
            main.clone(),
            text.clone(),
            offset,
        );
        tauri::async_runtime::block_on(found).expect("the command succeeds")
    };
    assert_eq!(
        ask("sum(values)", "sum")[0].path,
        project.path("src/math/sum.ts")
    );
    assert_eq!(ask("missing, useThing)", "missing")[0].path, main);

    project.write("src/nowhere.ts", "export const missing = 1;\n");
    state.files_changed(&[
        project.path("src/nowhere.ts"),
        "/another/project/file.ts".to_string(),
    ]);
    wait_for(&state, &root, |status| *status == ready(&root, FILES + 1));
    assert_eq!(
        ask("missing, useThing)", "missing")[0].path,
        project.path("src/nowhere.ts")
    );
}

#[test]
fn a_cut_list_of_usages_passes_through_the_answer_type_unchanged() {
    let example = fixtures().truncated_usages;
    let usages: Usages = serde_json::from_value(example.clone()).expect("usages");
    assert!(usages.truncated);
    assert_eq!(serde_json::to_value(&usages).unwrap(), example);
}

#[test]
fn the_atlas_examples_pass_through_the_view_type_unchanged() {
    let examples = fixtures().code_atlas;
    let views: Vec<Option<AtlasView>> = examples
        .iter()
        .map(|example| {
            let view = serde_json::from_value(example.result.clone()).expect("a view or null");
            assert_eq!(serde_json::to_value(&view).unwrap(), example.result);
            view
        })
        .collect();
    assert!(views.iter().any(Option::is_none));
    // One example is complete and says nothing about it, one is cut.
    let cut: Vec<bool> = views.iter().flatten().map(|view| view.truncated).collect();
    assert!(cut.contains(&true) && cut.contains(&false));
}

#[test]
fn code_atlas_answers_for_an_open_project_and_with_null_off_a_name() {
    let project = TestProject::copy_of("atlas");
    let root = project.root_text();
    let state = CodeIndexState::default();
    state.open(&root, |_| {}).unwrap();
    // Six code files and four documents.
    wait_for(&state, &root, |status| *status == ready(&root, 10));

    let path = project.path("src/ui/Toolbar.tsx");
    let text = project.read("src/ui/Toolbar.tsx");
    let ask = |offset: usize| {
        let project = state.project(Some(&root));
        answer(atlas(project, path.clone(), text.clone(), offset))
    };
    let view = ask(offset_of(&text, "<StatusIcon name=\"save\"", "StatusIcon"));
    assert_eq!(view["symbol"]["name"], "StatusIcon");
    assert_eq!(
        view["declaration"]["path"],
        project.path("src/ui/StatusIcon.tsx")
    );
    assert_eq!(view["usedBy"].as_array().unwrap().len(), 2);
    assert_eq!(
        view["mentions"][0]["path"],
        project.path("docs/overview.md")
    );
    assert_eq!(ask(offset_of(&text, "return (", "return")), Value::Null);

    // Without a project the answer stays inside the file.
    let alone = answer(atlas(None, path.clone(), text.clone(), ask_offset(&text)));
    assert_eq!(alone["usedBy"].as_array().unwrap().len(), 1);
    assert_eq!(alone["mentions"], serde_json::json!([]));
}

fn ask_offset(text: &str) -> usize {
    offset_of(text, "<StatusIcon name=\"save\"", "StatusIcon")
}
