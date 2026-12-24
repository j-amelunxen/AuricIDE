//! The Atlas of a symbol, asked of the fixture project `atlas`: code files in
//! two languages and the documents that write about them. A place is spelled
//! as (line, the name at its column, candidate), under its path in the project.

use super::project_tests::{at, Asked};
use super::{CodeLocation, Navigator, Usages, FILES_READ_BY_SPELLING};
use crate::code_index::answers::{AtlasFile, AtlasSymbol, AtlasView};
use crate::code_index::test_project::offset_of;

const ICON: &str = "src/ui/StatusIcon.tsx";
const SIDEBAR: &str = "src/ui/Sidebar.tsx";
const TOOLBAR: &str = "src/ui/Toolbar.tsx";
const OVERVIEW: &str = "docs/overview.md";
const GUIDE: &str = "docs/guide.md";
const PROSE: &str = "docs/prose.md";

type Places = Vec<(String, Vec<(usize, String, bool)>)>;

fn file(path: &str, places: &[(usize, &str)]) -> (String, Vec<(usize, String, bool)>) {
    let places = places.iter();
    let resolved = places.map(|(line, name)| (*line, name.to_string(), false));
    (path.to_string(), resolved.collect())
}

fn symbol(name: &str, kind: &str) -> AtlasSymbol {
    AtlasSymbol {
        name: name.to_string(),
        kind: kind.to_string(),
    }
}

impl Asked {
    fn atlas_in_text(&self, file: &str, text: &str, snippet: &str, word: &str) -> AtlasView {
        let navigator = Navigator::in_project(self.indexer.project());
        let offset = offset_of(text, snippet, word);
        let found = navigator.atlas(&self.project.path(file), text, offset);
        found.unwrap().expect("the offset is on a name")
    }

    /// The Atlas of `word`, which stands in `snippet` in a file.
    fn atlas(&self, file: &str, snippet: &str, word: &str) -> AtlasView {
        self.atlas_in_text(file, &self.project.read(file), snippet, word)
    }

    /// Files and their places, each file's path checked against the places
    /// listed under it.
    fn places(&self, files: &[AtlasFile]) -> Places {
        let spell = |file: &AtlasFile| {
            let places = file.locations.iter().map(|location| {
                assert_eq!(location.path, file.path);
                let (_, line, name, candidate) = self.project.spelled(location);
                (line, name, candidate)
            });
            let inside = file.path.strip_prefix(&self.project.root_text()).unwrap();
            (inside.trim_start_matches('/').to_string(), places.collect())
        };
        files.iter().map(spell).collect()
    }

    fn mentions(&self, file: &str, snippet: &str, word: &str) -> Places {
        self.places(&self.atlas(file, snippet, word).mentions)
    }
}

fn users_of_the_icon() -> Places {
    vec![
        file(SIDEBAR, &[(4, "Icon")]),
        file(TOOLBAR, &[(8, "StatusIcon"), (9, "StatusIcon")]),
    ]
}

fn mentions_of_the_icon() -> Places {
    vec![
        file(OVERVIEW, &[(3, "StatusIcon")]),
        file(GUIDE, &[(3, "StatusIcon"), (3, "StatusIcon")]),
    ]
}

// --- The whole answer

#[test]
fn a_symbol_comes_with_its_declaration_its_users_and_its_mentions() {
    let asked = Asked::scanned_in("atlas");
    let view = asked.atlas(TOOLBAR, "<StatusIcon name=\"save\"", "StatusIcon");
    assert_eq!(view.symbol, symbol("StatusIcon", "function"));
    let declaration = view.declaration.as_ref().expect("the import is followed");
    assert_eq!(
        asked.project.spelled(declaration),
        at(ICON, 3, "StatusIcon")
    );
    assert_eq!(asked.places(&view.used_by), users_of_the_icon());
    assert_eq!(asked.places(&view.mentions), mentions_of_the_icon());
}

#[test]
fn the_declaration_is_a_place_like_any_other() {
    let asked = Asked::scanned_in("atlas");
    let view = asked.atlas(TOOLBAR, "<StatusIcon name=\"save\"", "StatusIcon");
    assert_eq!(
        view.declaration,
        Some(CodeLocation {
            path: asked.project.path(ICON),
            line: 3,
            column: 17,
            length: 10,
            line_text: "export function StatusIcon({ name }: StatusIconProps) {".to_string(),
            candidate: false,
        })
    );
}

#[test]
fn the_users_are_what_find_usages_lists() {
    let asked = Asked::scanned_in("atlas");
    let text = asked.project.read(TOOLBAR);
    let path = asked.project.path(TOOLBAR);
    let offset = offset_of(&text, "<StatusIcon name=\"save\"", "StatusIcon");
    let navigator = Navigator::in_project(asked.indexer.project());
    let usages = navigator.usages(&path, &text, offset).unwrap().locations;
    let view = navigator.atlas(&path, &text, offset).unwrap().unwrap();
    let listed: Vec<CodeLocation> = view
        .used_by
        .into_iter()
        .flat_map(|file| file.locations)
        .collect();
    assert_eq!(listed, usages);
    assert_eq!(listed.len(), 3);
}

#[test]
fn a_name_under_an_alias_is_the_symbol_it_stands_for() {
    let asked = Asked::scanned_in("atlas");
    let view = asked.atlas(SIDEBAR, "<Icon name", "Icon");
    assert_eq!(view.symbol, symbol("StatusIcon", "function"));
    assert_eq!(asked.places(&view.used_by), users_of_the_icon());
    assert_eq!(asked.places(&view.mentions), mentions_of_the_icon());
}

#[test]
fn asked_at_the_declaration_the_declaring_file_is_no_user() {
    let asked = Asked::scanned_in("atlas");
    let view = asked.atlas(ICON, "function StatusIcon", "StatusIcon");
    assert_eq!(view.symbol, symbol("StatusIcon", "function"));
    let declaration = view.declaration.as_ref().unwrap();
    assert_eq!(
        asked.project.spelled(declaration),
        at(ICON, 3, "StatusIcon")
    );
    assert_eq!(asked.places(&view.used_by), users_of_the_icon());
}

#[test]
fn the_declaring_file_is_a_user_when_it_uses_the_name_too() {
    let asked = Asked::scanned_in("atlas");
    // Not saved: the editor's text counts for the open file.
    let text = format!(
        "{}\nexport const again = StatusIcon;\n",
        asked.project.read(ICON)
    );
    let view = asked.atlas_in_text(ICON, &text, "function StatusIcon", "StatusIcon");
    assert_eq!(
        asked.places(&view.used_by),
        [
            file(SIDEBAR, &[(4, "Icon")]),
            file(ICON, &[(7, "StatusIcon")]),
            file(TOOLBAR, &[(8, "StatusIcon"), (9, "StatusIcon")]),
        ]
    );
}

#[test]
fn the_open_file_is_read_as_the_editor_has_it() {
    let asked = Asked::scanned_in("atlas");
    let text = asked.project.read(TOOLBAR).replace(
        "      <StatusIcon name=\"undo\" />\n",
        "      <StatusIcon name=\"undo\" />\n      <StatusIcon name=\"redo\" />\n",
    );
    let view = asked.atlas_in_text(TOOLBAR, &text, "<StatusIcon name=\"redo\"", "StatusIcon");
    let places = [(8, "StatusIcon"), (9, "StatusIcon"), (10, "StatusIcon")];
    assert_eq!(
        asked.places(&view.used_by),
        [file(SIDEBAR, &[(4, "Icon")]), file(TOOLBAR, &places)]
    );
}

// --- Kinds of names

#[test]
fn a_member_has_candidates_and_no_declaration() {
    let asked = Asked::scanned_in("atlas");
    let view = asked.atlas(TOOLBAR, "client.send('opened')", "send");
    assert_eq!(view.symbol, symbol("send", "method"));
    assert_eq!(view.declaration, None);
    assert_eq!(
        asked.places(&view.used_by),
        [(TOOLBAR.to_string(), vec![(5, "send".to_string(), true)])]
    );
    assert_eq!(asked.places(&view.mentions), [file(GUIDE, &[(6, "send")])]);
}

#[test]
fn a_name_of_another_language() {
    let asked = Asked::scanned_in("atlas");
    let view = asked.atlas("tools/main.py", "render_report([", "render_report");
    assert_eq!(view.symbol, symbol("render_report", "function"));
    let declaration = view.declaration.as_ref().unwrap();
    assert_eq!(
        asked.project.spelled(declaration),
        at("tools/report.py", 1, "render_report")
    );
    assert_eq!(
        asked.places(&view.used_by),
        [file("tools/main.py", &[(3, "render_report")])]
    );
    assert_eq!(
        asked.places(&view.mentions),
        [
            file("docs/broken.md", &[(3, "render_report")]),
            file(GUIDE, &[(7, "render_report")]),
        ]
    );
}

#[test]
fn documents_take_no_place_among_the_files_read_for_a_member() {
    let asked = Asked::scanned_in("atlas");
    // More documents that write the member than files are read for one, and
    // a code file whose path comes behind all of them.
    let mut written = Vec::new();
    for number in 0..=FILES_READ_BY_SPELLING {
        let document = format!("docs/many/{number:03}.md");
        asked.project.write(&document, "`client.send()`\n");
        written.push(asked.project.path(&document));
    }
    asked
        .project
        .write("src/zebra.ts", "export const sent = queue.send(1);\n");
    written.push(asked.project.path("src/zebra.ts"));
    asked.indexer.apply_changes(&written);

    let view = asked.atlas(TOOLBAR, "client.send('opened')", "send");
    let users: Vec<String> = asked
        .places(&view.used_by)
        .into_iter()
        .map(|(path, _)| path)
        .collect();
    assert_eq!(users, ["src/ui/Toolbar.tsx", "src/zebra.ts"]);
    // The documents are mentions, and no more of them are read than that.
    assert_eq!(view.mentions.len(), FILES_READ_BY_SPELLING);
}

const AREA: &str = "function area<Side>(side: Side) {\n  return [side, side];\n}\n";

fn in_one_file(text: &str, snippet: &str, word: &str) -> Option<AtlasView> {
    let offset = offset_of(text, snippet, word);
    let found = Navigator::in_file().atlas("/workspace/area.ts", text, offset);
    found.unwrap()
}

#[test]
fn a_local_name_needs_no_project() {
    let view = in_one_file(AREA, "(side: Side", "side").unwrap();
    assert_eq!(view.symbol, symbol("side", "parameter"));
    assert_eq!(view.declaration.as_ref().map(|found| found.line), Some(1));
    assert_eq!(view.used_by.len(), 1);
    assert_eq!(view.used_by[0].path, "/workspace/area.ts");
    let columns = view.used_by[0].locations.iter();
    let columns: Vec<_> = columns.map(|used| (used.line, used.column)).collect();
    assert_eq!(columns, [(2, 11), (2, 17)]);
    assert_eq!(view.mentions, []);
}

#[test]
fn a_kind_of_two_words_is_written_as_two_words() {
    let view = in_one_file(AREA, "area<Side>", "Side").unwrap();
    assert_eq!(view.symbol, symbol("Side", "type parameter"));
}

#[test]
fn a_name_nothing_declares_is_just_a_name() {
    let view = in_one_file(
        "console.log(1);\nconsole.log(2);\n",
        "console.log(1)",
        "console",
    );
    let view = view.unwrap();
    assert_eq!(view.symbol, symbol("console", "name"));
    assert_eq!(view.declaration, None);
    assert_eq!(view.used_by[0].locations.len(), 2);
}

#[test]
fn a_whole_file_under_a_name_is_a_module() {
    let asked = Asked::scanned_in("project");
    let view = asked.atlas("src/main.ts", "new shapes.Disc()", "shapes");
    assert_eq!(view.symbol, symbol("shapes", "module"));
    let declaration = view.declaration.unwrap();
    assert_eq!((declaration.line, declaration.length), (1, 0));
    assert!(declaration.path.ends_with("src/shapes/index.ts"));
}

// --- No answer

#[test]
fn an_offset_that_is_on_no_name_has_no_atlas() {
    assert_eq!(in_one_file(AREA, "return [", "return"), None);
    assert_eq!(in_one_file(AREA, "{\n", "{"), None);
    let found = Navigator::in_file().atlas("/workspace/notes.txt", AREA, 9);
    assert_eq!(found, Ok(None));
}

#[test]
fn a_document_has_no_atlas_and_answers_no_other_question() {
    let asked = Asked::scanned_in("atlas");
    let navigator = Navigator::in_project(asked.indexer.project());
    let path = asked.project.path(OVERVIEW);
    let text = asked.project.read(OVERVIEW);
    let offset = offset_of(&text, "`StatusIcon`", "StatusIcon");
    assert_eq!(navigator.atlas(&path, &text, offset), Ok(None));
    assert_eq!(navigator.occurrences(&path, &text, offset), Ok(None));
    assert_eq!(navigator.declarations(&path, &text, offset), Ok(Vec::new()));
    assert_eq!(
        navigator.usages(&path, &text, offset),
        Ok(Usages::default())
    );
}

// --- Mentions

#[test]
fn a_mention_is_placed_by_the_editors_count() {
    let asked = Asked::scanned_in("atlas");
    let view = asked.atlas(ICON, "function StatusIcon", "StatusIcon");
    let guide = &view.mentions[1];
    assert_eq!(guide.path, asked.project.path(GUIDE));
    // Two letters in front of the name take two bytes each.
    let line = "Größe und Farbe: the file is `ui/StatusIcon.tsx`, and `StatusIcon()` is";
    let place = |column| CodeLocation {
        path: asked.project.path(GUIDE),
        line: 3,
        column,
        length: 10,
        line_text: line.to_string(),
        candidate: false,
    };
    assert_eq!(guide.locations, [place(34), place(56)]);
}

#[test]
fn a_word_in_prose_or_in_a_fenced_block_is_no_mention() {
    let asked = Asked::scanned_in("atlas");
    assert!(asked.project.read(PROSE).contains("StatusIcon"));
    let mentions = asked.mentions(ICON, "function StatusIcon", "StatusIcon");
    assert!(mentions.iter().all(|(path, _)| path != PROSE));
    let index = asked.indexer.project().index();
    let using = index.files_using_name("StatusIcon").unwrap();
    assert!(using.contains(&asked.project.path(OVERVIEW)));
    assert!(!using.contains(&asked.project.path(PROSE)));
}

#[test]
fn a_document_that_links_to_the_declaring_file_comes_first() {
    let asked = Asked::scanned_in("atlas");
    // By path the guide would come first.
    let mentions = asked.mentions(ICON, "function StatusIcon", "StatusIcon");
    let paths: Vec<&str> = mentions.iter().map(|(path, _)| path.as_str()).collect();
    assert_eq!(paths, [OVERVIEW, GUIDE]);

    // A link to another file does not count for this symbol.
    let linked = "`StatusIcon` and `render_report`, see [the tool](../tools/report.py).\n";
    asked.project.write("docs/zebra.md", linked);
    asked
        .indexer
        .apply_changes(&[asked.project.path("docs/zebra.md")]);
    let mentions = asked.mentions(ICON, "function StatusIcon", "StatusIcon");
    let paths: Vec<&str> = mentions.iter().map(|(path, _)| path.as_str()).collect();
    assert_eq!(paths, [OVERVIEW, GUIDE, "docs/zebra.md"]);
    let mentions = asked.mentions("tools/main.py", "render_report([", "render_report");
    let paths: Vec<&str> = mentions.iter().map(|(path, _)| path.as_str()).collect();
    assert_eq!(paths, ["docs/zebra.md", "docs/broken.md", GUIDE]);
}

#[test]
fn a_document_is_read_only_when_the_index_says_it_uses_the_name() {
    let asked = Asked::scanned_in("atlas");
    // On disk, and the index was not told.
    asked.project.write("docs/late.md", "`StatusIcon` again.\n");
    assert_eq!(
        asked.mentions(ICON, "function StatusIcon", "StatusIcon"),
        mentions_of_the_icon()
    );
}

#[test]
fn a_changed_document_is_read_again() {
    let asked = Asked::scanned_in("atlas");
    let prose = asked.project.read(PROSE);
    let changed = format!("{prose}\nNow it does: `StatusIcon`.\n");
    asked.project.write(PROSE, &changed);
    asked.indexer.apply_changes(&[asked.project.path(PROSE)]);
    let mut expected = mentions_of_the_icon();
    expected.push(file(PROSE, &[(13, "StatusIcon")]));
    assert_eq!(
        asked.mentions(ICON, "function StatusIcon", "StatusIcon"),
        expected
    );

    asked
        .project
        .write(OVERVIEW, "# Components\n\nNothing about icons.\n");
    asked.project.remove(GUIDE);
    let changed = [asked.project.path(OVERVIEW), asked.project.path(GUIDE)];
    asked.indexer.apply_changes(&changed);
    assert_eq!(
        asked.mentions(ICON, "function StatusIcon", "StatusIcon"),
        [file(PROSE, &[(13, "StatusIcon")])]
    );
}

#[test]
fn a_symbol_no_document_writes_about_has_no_mentions() {
    let asked = Asked::scanned_in("atlas");
    let view = asked.atlas("src/client.ts", "class Client", "Client");
    assert_eq!(view.symbol, symbol("Client", "class"));
    assert_eq!(view.mentions, []);
}

// --- The shape on the wire

#[test]
fn a_view_serialises_with_camel_case_keys() {
    let asked = Asked::scanned_in("atlas");
    let view = asked.atlas(ICON, "function StatusIcon", "StatusIcon");
    let json = serde_json::to_value(&view).unwrap();
    let mut keys: Vec<&String> = json.as_object().unwrap().keys().collect();
    keys.sort();
    assert_eq!(keys, ["declaration", "mentions", "symbol", "usedBy"]);
    assert_eq!(
        json["symbol"],
        serde_json::json!({ "name": "StatusIcon", "kind": "function" })
    );
    assert_eq!(json["usedBy"][0]["path"], asked.project.path(SIDEBAR));
    assert_eq!(json["usedBy"][0]["locations"][0]["line"], 4);
    assert!(json["mentions"][0]["locations"][0]
        .get("candidate")
        .is_none());
}
