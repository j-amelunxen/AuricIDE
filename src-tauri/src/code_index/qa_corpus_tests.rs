//! QA: answers for a list of questions about a real project, written to a
//! file so they can be compared with those of a compiler, and the cost of a
//! project with many files. Left out of the suite.
//!
//! `QA_ROOT` is the project, `QA_QUESTIONS` a JSON list of
//! `{"path": …, "offset": …}`, `QA_ANSWERS` the file to write.

use super::indexer::Indexer;
use super::navigator::Navigator;
use super::project::Project;
use super::source_text::SourceText;
use super::symbol_index::SymbolIndex;
use super::test_sandbox::Sandbox;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::time::Instant;

#[derive(Deserialize)]
struct Question {
    path: String,
    offset: usize,
}

/// The name at a question and how many other files of each type write it,
/// so the comparison can count how often the limit of files read by
/// spelling is reached.
fn written_in(project: &Project, path: &str, text: &str, offset: usize) -> Value {
    let file = SourceText::open(path, text).ok().flatten();
    let Some((name, member)) = file.as_ref().and_then(|file| file.name_at(offset)) else {
        return Value::Null;
    };
    let files = project.index().files_using_name(name).unwrap();
    let mut by_type: BTreeMap<String, usize> = BTreeMap::new();
    for other in files.iter().filter(|other| *other != path) {
        let extension = Path::new(other).extension().unwrap_or_default();
        *by_type
            .entry(extension.to_string_lossy().into_owned())
            .or_default() += 1;
    }
    json!({ "name": name, "member": member, "files": by_type })
}

#[test]
#[ignore = "QA tool: needs QA_ROOT, QA_QUESTIONS and QA_ANSWERS"]
fn answers_for_a_list_of_questions() {
    let variable = |name: &str| std::env::var(name).expect("the variable is set");
    let root = variable("QA_ROOT");
    let folder = tempfile::tempdir().unwrap();
    let index = SymbolIndex::open_at(&folder.path().join("index.db")).unwrap();
    let indexer = Indexer::open_with(Path::new(&root), index, |_| {}).unwrap();
    println!("{:?}", indexer.scan());
    let questions = std::fs::read_to_string(variable("QA_QUESTIONS")).unwrap();
    let questions: Vec<Question> = serde_json::from_str(&questions).unwrap();
    let mut texts: HashMap<String, String> = HashMap::new();
    let navigator = Navigator::in_project(indexer.project());
    let mut answers = Vec::new();
    for Question { path, offset } in questions {
        let text = texts
            .entry(path.clone())
            .or_insert_with(|| std::fs::read_to_string(&path).unwrap());
        let start = Instant::now();
        let usages = navigator.usages(&path, text, offset).unwrap();
        let took = start.elapsed().as_secs_f64() * 1000.0;
        let declarations = navigator.declarations(&path, text, offset).unwrap();
        let written = written_in(indexer.project(), &path, text, offset);
        answers.push(json!({
            "usages": usages.locations,
            "truncated": usages.truncated,
            "declarations": declarations,
            "ms": took,
            "written": written,
        }));
    }
    std::fs::write(variable("QA_ANSWERS"), json!(answers).to_string()).unwrap();
}

#[test]
#[ignore = "QA measurement: 20,000 files"]
fn a_project_with_twenty_thousand_files() {
    let project = Sandbox::with(&[("shared/log.ts", "export function log(text: string) {}\n")]);
    for n in 0..20_000 {
        let text = format!(
            "import {{ log }} from '../../shared/log';\nimport {{ make{prev} }} from './f{prev}';\n\
             export interface Item{n} {{ id: number; title: string }}\n\
             export function make{n}(id: number): Item{n} {{\n  log('make');\n  make{prev}(id);\n  return {{ id, title: `t${{id}}` }};\n}}\n",
            prev = if n % 200 == 0 { n } else { n - 1 },
        );
        project.write(&format!("src/m{}/f{n}.ts", n / 200), &text);
    }
    let indexer = project.indexer();
    let timed = |name: &str, work: &mut dyn FnMut()| {
        let start = Instant::now();
        work();
        println!("QA 20k {name}: {:?}", start.elapsed());
    };
    timed("first scan", &mut || println!("{:?}", indexer.scan()));
    timed("unchanged scan", &mut || println!("{:?}", indexer.scan()));
    let size = |name: &str| std::fs::metadata(project.path(name)).map_or(0, |file| file.len());
    println!(
        "QA 20k index {} bytes, wal {} bytes",
        size(".auric/code-index.db"),
        size(".auric/code-index.db-wal")
    );
    timed("usages in 20,000 files", &mut || {
        let found = project.usages(&indexer, "shared/log.ts", "log", "log");
        println!("{} places", found.len());
    });
    timed("usages in one file", &mut || {
        let found = project.usages(&indexer, "src/m0/f5.ts", "make5(", "make5");
        println!("{found:?}");
    });
    timed("usages of a member spelled everywhere", &mut || {
        let found = project.usages(&indexer, "src/m0/f5.ts", "id: number; title", "id");
        println!("{} places", found.len());
    });
    timed("one changed file", &mut || {
        indexer.apply_changes(&[project.path("src/m0/f5.ts")])
    });
    timed("one new file", &mut || {
        project.write("src/m0/new.ts", "export const x = 1;\n");
        indexer.apply_changes(&[project.path("src/m0/new.ts")]);
    });
    timed("a watcher batch of nothing", &mut || {
        indexer.apply_changes(&["/x/y".to_string()])
    });
    timed("opening the index again", &mut || drop(project.indexer()));
}
