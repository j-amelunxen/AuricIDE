//! Questions that leave the open file, asked of the fixture project. A
//! location is spelled as (path in the project, line, the name at its column,
//! candidate).

use super::{CodeLocation, Navigator};
use crate::code_index::indexer::Indexer;
use crate::code_index::symbol_index::INDEX_FILE;
use crate::code_index::test_project::{offset_of, TestProject};

pub(super) type Spelled = (String, usize, String, bool);

pub(super) fn at(path: &str, line: usize, name: &str) -> Spelled {
    (path.to_string(), line, name.to_string(), false)
}

pub(super) fn candidate(path: &str, line: usize, name: &str) -> Spelled {
    (path.to_string(), line, name.to_string(), true)
}

pub(super) struct Asked {
    pub(super) project: TestProject,
    pub(super) indexer: Indexer,
}

impl Asked {
    fn scanned() -> Self {
        Self::scanned_in("project")
    }

    /// The same for another of the fixture projects.
    pub(super) fn scanned_in(fixture: &str) -> Self {
        let project = TestProject::copy_of(fixture);
        let indexer = project.scanned();
        Self { project, indexer }
    }

    fn spell(&self, found: Vec<CodeLocation>) -> Vec<Spelled> {
        found
            .iter()
            .map(|location| self.project.spelled(location))
            .collect()
    }

    pub(super) fn declarations_in_text(
        &self,
        file: &str,
        text: &str,
        snippet: &str,
        word: &str,
    ) -> Vec<Spelled> {
        let navigator = Navigator::in_project(self.indexer.project());
        let offset = offset_of(text, snippet, word);
        let found = navigator.declarations(&self.project.path(file), text, offset);
        self.spell(found.unwrap())
    }

    /// The declarations of `word`, which stands in `snippet` in a file.
    pub(super) fn declarations(&self, file: &str, snippet: &str, word: &str) -> Vec<Spelled> {
        self.declarations_in_text(file, &self.project.read(file), snippet, word)
    }

    fn usages_in_text(&self, file: &str, text: &str, snippet: &str, word: &str) -> Vec<Spelled> {
        let navigator = Navigator::in_project(self.indexer.project());
        let offset = offset_of(text, snippet, word);
        let found = navigator.usages(&self.project.path(file), text, offset);
        self.spell(found.unwrap().locations)
    }

    pub(super) fn usages(&self, file: &str, snippet: &str, word: &str) -> Vec<Spelled> {
        self.usages_in_text(file, &self.project.read(file), snippet, word)
    }
}

const MAIN: &str = "src/main.ts";
const SUM: &str = "src/math/sum.ts";
const CIRCLE: &str = "src/shapes/circle.ts";
const SQUARE: &str = "src/shapes/Square.tsx";

fn uses_of_sum() -> Vec<Spelled> {
    vec![
        at("src/legacy/tool.js", 4, "sum"),
        at(MAIN, 12, "sum"),
        at(MAIN, 12, "add"),
        at("src/math/average.ts", 4, "sum"),
        at("src/views/Panel.tsx", 5, "plus"),
    ]
}

// --- Declarations

#[test]
fn an_import_by_relative_path_leads_to_the_declaration() {
    let asked = Asked::scanned();
    assert_eq!(
        asked.declarations(MAIN, "sum(values)", "sum"),
        [at(SUM, 3, "sum")]
    );
    assert_eq!(
        asked.declarations(MAIN, "2, LIMIT]", "LIMIT"),
        [at(SUM, 7, "LIMIT")]
    );
    assert_eq!(
        asked.declarations("src/math/average.ts", "sum(values)", "sum"),
        [at(SUM, 3, "sum")]
    );
}

#[test]
fn the_declaration_comes_with_its_line_and_column() {
    let asked = Asked::scanned();
    let navigator = Navigator::in_project(asked.indexer.project());
    let text = asked.project.read(MAIN);
    let offset = offset_of(&text, "sum(values)", "sum");
    let found = navigator.declarations(&asked.project.path(MAIN), &text, offset);
    assert_eq!(
        found.unwrap(),
        [CodeLocation {
            path: asked.project.path(SUM),
            line: 3,
            column: 17,
            length: 3,
            line_text: "export function sum(values: number[]): number {".to_string(),
            candidate: false,
        }]
    );
}

#[test]
fn asking_on_the_import_itself_leads_to_the_declaration_too() {
    let asked = Asked::scanned();
    assert_eq!(
        asked.declarations(MAIN, "{ sum, LIMIT }", "sum"),
        [at(SUM, 3, "sum")]
    );
}

#[test]
fn an_alias_and_a_chain_of_re_exports_are_followed() {
    let asked = Asked::scanned();
    // '@/math' is `src/math/index.ts`, which passes `average` on with `export *`
    // and `sum` under the name `add`.
    assert_eq!(
        asked.declarations(MAIN, "average(values)", "average"),
        [at("src/math/average.ts", 3, "average")]
    );
    assert_eq!(
        asked.declarations(MAIN, "add(values)", "add"),
        [at(SUM, 3, "sum")]
    );
    assert_eq!(
        asked.declarations("src/views/Panel.tsx", "plus([1, 2])", "plus"),
        [at(SUM, 3, "sum")]
    );
}

#[test]
fn a_type_import_leads_to_the_type() {
    let asked = Asked::scanned();
    assert_eq!(
        asked.declarations(MAIN, "circle: Circle", "Circle"),
        [at(CIRCLE, 1, "Circle")]
    );
}

#[test]
fn a_default_import_leads_to_the_default_export() {
    let asked = Asked::scanned();
    let square = [at(SQUARE, 1, "Square")];
    assert_eq!(
        asked.declarations(MAIN, "DefaultSquare, tone", "DefaultSquare"),
        square
    );
    // `export { default as Square } from './Square'`
    assert_eq!(asked.declarations(MAIN, "(Square, ", "Square"), square);
    assert_eq!(
        asked.declarations("src/views/Panel.tsx", "<Square side", "Square"),
        square
    );
}

#[test]
fn a_default_export_without_a_name_is_found_at_its_keyword() {
    let asked = Asked::scanned();
    asked
        .project
        .write("src/config.ts", "export default { side: 1 };\n");
    asked
        .indexer
        .apply_changes(&[asked.project.path("src/config.ts")]);
    let text = "import config from './config';\nconfig;\n";
    assert_eq!(
        asked.declarations_in_text("src/reader.ts", text, "config;", "config"),
        [at("src/config.ts", 1, "default")]
    );
}

#[test]
fn a_file_imported_as_a_whole_leads_to_the_file_and_its_members_to_their_declarations() {
    let asked = Asked::scanned();
    let navigator = Navigator::in_project(asked.indexer.project());
    let text = asked.project.read(MAIN);
    let offset = offset_of(&text, "new shapes.Disc", "shapes");
    let found = navigator.declarations(&asked.project.path(MAIN), &text, offset);
    assert_eq!(
        found.unwrap(),
        [CodeLocation {
            path: asked.project.path("src/shapes/index.ts"),
            line: 1,
            column: 1,
            length: 0,
            line_text: "export * from './circle';".to_string(),
            candidate: false,
        }]
    );
    assert_eq!(
        asked.declarations(MAIN, "shapes.Disc()", "Disc"),
        [at(CIRCLE, 6, "Disc")]
    );
    assert_eq!(
        asked.declarations(MAIN, "tone: shapes.Tone", "Tone"),
        [at(CIRCLE, 14, "Tone")]
    );
}

#[test]
fn a_javascript_file_follows_its_imports_the_same_way() {
    let asked = Asked::scanned();
    assert_eq!(
        asked.declarations("src/legacy/tool.js", "sum([1, 2])", "sum"),
        [at(SUM, 3, "sum")]
    );
    assert_eq!(
        asked.declarations("src/legacy/tool.js", "helper()", "helper"),
        [at("src/legacy/lib/helper.js", 1, "helper")]
    );
}

#[test]
fn a_same_spelled_import_from_another_file_leads_to_that_file() {
    let asked = Asked::scanned();
    assert_eq!(
        asked.declarations("src/other/shadow.ts", "sum(1, 2)", "sum"),
        [at("src/other/local-sum.ts", 1, "sum")]
    );
}

#[test]
fn a_name_declared_in_the_file_stays_in_the_file() {
    let asked = Asked::scanned();
    assert_eq!(
        asked.declarations(MAIN, "sum(values)", "values"),
        [at(MAIN, 11, "values")]
    );
    assert_eq!(
        asked.declarations("src/other/total.ts", "sum + sum", "sum"),
        [at("src/other/total.ts", 1, "sum")]
    );
}

#[test]
fn a_member_finds_the_declarations_spelled_like_it_as_candidates() {
    let asked = Asked::scanned();
    let navigator = Navigator::in_project(asked.indexer.project());
    let text = asked.project.read(MAIN);
    let offset = offset_of(&text, "client.send(", "send");
    let found = navigator.declarations(&asked.project.path(MAIN), &text, offset);
    assert_eq!(
        found.unwrap(),
        [CodeLocation {
            path: asked.project.path("src/client.ts"),
            line: 4,
            column: 3,
            length: 4,
            line_text: "  send(message: string) {".to_string(),
            candidate: true,
        }]
    );
    assert_eq!(
        asked.declarations(MAIN, "circle.area()", "area"),
        [candidate(CIRCLE, 3, "area"), candidate(CIRCLE, 9, "area")]
    );
    assert_eq!(
        asked.declarations(MAIN, "Tone.Dark", "Dark"),
        [candidate(CIRCLE, 16, "Dark")]
    );
}

#[test]
fn a_member_of_the_open_file_is_read_from_the_editor_text() {
    let asked = Asked::scanned();
    let client = "src/client.ts";
    assert_eq!(
        asked.declarations(client, "client.send('ready')", "send"),
        [candidate(client, 4, "send")]
    );
    // On the declaration itself there is nothing to guess.
    assert_eq!(
        asked.declarations(client, "send(message", "send"),
        [at(client, 4, "send")]
    );

    let unsaved = "export class Client {\n  deliver(message: string) {}\n}\nclient.deliver('x');\n";
    assert_eq!(
        asked.declarations_in_text(client, unsaved, "client.deliver", "deliver"),
        [candidate(client, 2, "deliver")]
    );
}

#[test]
fn an_import_that_cannot_be_followed_offers_what_is_exported_under_its_name() {
    let asked = Asked::scanned();
    assert_eq!(
        asked.declarations(MAIN, "missing, useThing)", "useThing"),
        [candidate("src/other/hooks.ts", 1, "useThing")]
    );
    // Nothing in the project is called `missing`: the import line is all there is.
    assert_eq!(
        asked.declarations(MAIN, "missing, useThing)", "missing"),
        [at(MAIN, 8, "missing")]
    );
}

#[test]
fn a_name_from_nowhere_offers_the_declarations_spelled_like_it() {
    let asked = Asked::scanned();
    assert_eq!(
        asked.declarations("src/legacy/globals.js", "(LIMIT)", "LIMIT"),
        [candidate(SUM, 7, "LIMIT")]
    );
    assert_eq!(
        asked.declarations("src/legacy/globals.js", "console", "console"),
        []
    );
}

#[test]
fn the_editor_text_counts_and_not_the_file_on_disk() {
    let asked = Asked::scanned();
    let unsaved = "// 🙂 not saved yet\nimport { average as mean } from './math';\nmean([1]);\n";
    assert_eq!(
        asked.declarations_in_text(MAIN, unsaved, "mean([1])", "mean"),
        [at("src/math/average.ts", 3, "average")]
    );
}

#[test]
fn before_the_scan_the_answer_stays_in_the_file() {
    let project = TestProject::copy();
    let asked = Asked {
        indexer: project.indexer(),
        project,
    };
    assert_eq!(
        asked.declarations(MAIN, "sum(values)", "sum"),
        [at(MAIN, 2, "sum")]
    );
    assert_eq!(
        asked.usages(MAIN, "{ sum, LIMIT }", "sum"),
        [at(MAIN, 12, "sum")]
    );
    assert_eq!(asked.declarations(MAIN, "client.send(", "send"), []);
}

// --- Usages

#[test]
fn the_uses_of_a_declaration_are_listed_from_every_file_that_imports_it() {
    let asked = Asked::scanned();
    assert_eq!(asked.usages(SUM, "function sum(", "sum"), uses_of_sum());
}

#[test]
fn the_same_uses_are_listed_from_any_of_them() {
    let asked = Asked::scanned();
    assert_eq!(asked.usages(MAIN, "sum(values)", "sum"), uses_of_sum());
    assert_eq!(asked.usages(MAIN, "add(values)", "add"), uses_of_sum());
    assert_eq!(asked.usages(MAIN, "{ sum, LIMIT }", "sum"), uses_of_sum());
    assert_eq!(
        asked.usages("src/views/Panel.tsx", "plus([1, 2])", "plus"),
        uses_of_sum()
    );
    assert_eq!(
        asked.usages("src/legacy/tool.js", "sum([1, 2])", "sum"),
        uses_of_sum()
    );
}

#[test]
fn a_use_comes_with_its_line_and_column() {
    let asked = Asked::scanned();
    let navigator = Navigator::in_project(asked.indexer.project());
    let text = asked.project.read(SUM);
    let offset = offset_of(&text, "function sum(", "sum");
    let found = navigator
        .usages(&asked.project.path(SUM), &text, offset)
        .unwrap()
        .locations;
    assert_eq!(
        found[2],
        CodeLocation {
            path: asked.project.path(MAIN),
            line: 12,
            column: 26,
            length: 3,
            line_text: "console.log(sum(values), add(values), average(values));".to_string(),
            candidate: false,
        }
    );
}

#[test]
fn a_same_spelled_name_that_is_something_else_is_not_a_use() {
    let asked = Asked::scanned();
    let files: Vec<String> = uses_of_sum().into_iter().map(|(path, ..)| path).collect();
    // `src/other/total.ts` declares its own `sum`, `src/other/shadow.ts`
    // imports another one, and `src/math/index.ts` only passes it on.
    for other in [
        "src/other/total.ts",
        "src/other/shadow.ts",
        "src/math/index.ts",
    ] {
        assert!(!files.contains(&other.to_string()));
    }
    assert_eq!(
        asked.usages("src/other/local-sum.ts", "const sum", "sum"),
        [at("src/other/shadow.ts", 3, "sum")]
    );
    assert_eq!(
        asked.usages("src/other/total.ts", "const sum", "sum"),
        [
            at("src/other/total.ts", 3, "sum"),
            at("src/other/total.ts", 3, "sum")
        ]
    );
    // `src/legacy/globals.js` spells `LIMIT` without importing it.
    assert_eq!(
        asked.usages(SUM, "const LIMIT", "LIMIT"),
        [at(MAIN, 11, "LIMIT")]
    );
}

#[test]
fn the_uses_of_a_default_export_are_found_under_every_local_name() {
    let asked = Asked::scanned();
    let expected = [
        at(MAIN, 17, "Square"),
        at(MAIN, 17, "DefaultSquare"),
        at("src/views/Panel.tsx", 5, "Square"),
    ];
    assert_eq!(asked.usages(SQUARE, "function Square", "Square"), expected);
    assert_eq!(
        asked.usages(MAIN, "DefaultSquare, tone", "DefaultSquare"),
        expected
    );
}

#[test]
fn a_use_through_a_file_imported_as_a_whole_is_found() {
    let asked = Asked::scanned();
    assert_eq!(
        asked.usages(CIRCLE, "class Disc", "Disc"),
        [at(MAIN, 14, "Disc")]
    );
    let tone = [at(MAIN, 15, "Tone"), at(MAIN, 15, "Tone")];
    assert_eq!(asked.usages(CIRCLE, "enum Tone", "Tone"), tone);
    assert_eq!(asked.usages(MAIN, "tone: shapes.Tone", "Tone"), tone);
    assert_eq!(
        asked.usages(CIRCLE, "interface Circle", "Circle"),
        [at(MAIN, 14, "Circle"), at(CIRCLE, 6, "Circle"),]
    );
}

#[test]
fn the_uses_in_the_open_file_come_from_the_editor_text() {
    let asked = Asked::scanned();
    let unsaved = format!("{}sum([3]);\n", asked.project.read(MAIN));
    let mut expected = uses_of_sum();
    expected.insert(3, at(MAIN, 18, "sum"));
    assert_eq!(
        asked.usages_in_text(MAIN, &unsaved, "sum(values)", "sum"),
        expected
    );

    // An import the index has not seen yet counts as well.
    let unsaved = "import { sum as fresh } from './math/sum';\nfresh([1]);\n";
    let found = asked.usages_in_text("src/client.ts", unsaved, "fresh([1])", "fresh");
    assert!(found.contains(&at("src/client.ts", 2, "fresh")));
    assert!(found.contains(&at(MAIN, 12, "sum")));
}

#[test]
fn a_name_that_stays_in_the_file_has_its_uses_there() {
    let asked = Asked::scanned();
    assert_eq!(
        asked.usages(MAIN, "const values", "values"),
        [
            at(MAIN, 12, "values"),
            at(MAIN, 12, "values"),
            at(MAIN, 12, "values")
        ]
    );
    assert_eq!(
        asked.usages(MAIN, "console.log(sum", "console"),
        [at(MAIN, 12, "console"), at(MAIN, 17, "console"),]
    );
}

#[test]
fn the_uses_of_a_member_are_candidates_from_the_files_that_spell_it() {
    let asked = Asked::scanned();
    let expected = [
        candidate("src/client.ts", 10, "send"),
        candidate(MAIN, 16, "send"),
    ];
    assert_eq!(
        asked.usages("src/client.ts", "send(message", "send"),
        expected
    );
    assert_eq!(asked.usages(MAIN, "client.send(", "send"), expected);
    assert_eq!(
        asked.usages("src/client.ts", "status = 'idle'", "status"),
        [candidate("src/client.ts", 5, "status")]
    );
}

#[test]
fn a_member_nobody_declares_is_looked_for_in_the_open_file_only() {
    let asked = Asked::scanned();
    // `values.length` is spelled in `src/math/average.ts` twice.
    assert_eq!(
        asked.usages(SUM, "values.reduce", "reduce"),
        [candidate(SUM, 4, "reduce")]
    );
    let text = "values.length;\n";
    assert_eq!(
        asked.usages_in_text("src/fresh.ts", text, "values.length", "length"),
        [candidate("src/fresh.ts", 1, "length")]
    );
}

#[test]
fn uses_follow_a_file_that_changed_on_disk() {
    let asked = Asked::scanned();
    asked.project.write(
        "src/other/total.ts",
        "import { sum } from '@/math';\n\nexport const doubled = sum([1]) + sum([2]);\n",
    );
    asked
        .indexer
        .apply_changes(&[asked.project.path("src/other/total.ts")]);
    let mut expected = uses_of_sum();
    expected.push(at("src/other/total.ts", 3, "sum"));
    expected.push(at("src/other/total.ts", 3, "sum"));
    expected.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(asked.usages(SUM, "function sum(", "sum"), expected);

    asked.project.remove("src/legacy/tool.js");
    asked
        .indexer
        .apply_changes(&[asked.project.path("src/legacy/tool.js")]);
    assert_eq!(asked.usages(SUM, "function sum(", "sum"), expected[1..]);
}

#[test]
fn an_index_that_cannot_be_read_is_an_error_and_not_an_empty_answer() {
    let asked = Asked::scanned();
    // The index file loses its tables behind the back of the open connection.
    let index_file = asked.project.root.join(".auric").join(INDEX_FILE);
    let raw = rusqlite::Connection::open(index_file).unwrap();
    raw.execute_batch("DROP TABLE declarations; DROP TABLE imports; DROP TABLE used_names;")
        .unwrap();
    drop(raw);

    let navigator = Navigator::in_project(asked.indexer.project());
    let main = asked.project.path(MAIN);
    let text = asked.project.read(MAIN);
    // Each with whether its declarations, its usages and its Atlas need the
    // index. The text alone says where a name of the file is declared, and
    // where a name is used that no other file can import. The Atlas always
    // asks for the documents that mention the name.
    let questions = [
        ("sum(values)", "sum", (true, true, true)),
        ("values = [", "values", (false, false, true)),
        ("client.send(", "send", (true, true, true)),
        ("console.log(sum", "console", (true, false, true)),
    ];
    for (snippet, word, fails) in questions {
        let offset = offset_of(&text, snippet, word);
        let declarations = navigator.declarations(&main, &text, offset);
        let usages = navigator.usages(&main, &text, offset);
        let atlas = navigator.atlas(&main, &text, offset);
        let failed = (declarations.is_err(), usages.is_err(), atlas.is_err());
        assert_eq!(failed, fails, "{word}");
    }
    // A question that stays in the file needs no index.
    let in_file = navigator.occurrences(&main, &text, offset_of(&text, "sum(values)", "sum"));
    assert!(in_file.unwrap().is_some());
}
