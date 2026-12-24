//! What the scanner takes out of a document, and where its links lead.

use super::scan;
use crate::code_index::test_project::leads_to;

fn names(text: &str) -> Vec<&str> {
    let found = scan(text).names.into_iter();
    found.map(|range| &text[range]).collect()
}

fn links(text: &str) -> Vec<&str> {
    let found = scan(text).links.into_iter();
    found.map(|range| &text[range]).collect()
}

const NOTHING: [&str; 0] = [];

// --- Names

#[test]
fn a_name_in_a_code_span_is_used() {
    assert_eq!(
        names("The `StatusIcon` component takes `x` and `_id`."),
        ["StatusIcon", "x", "_id"]
    );
}

#[test]
fn a_word_in_prose_is_not() {
    assert_eq!(names("The StatusIcon component takes x."), NOTHING);
}

#[test]
fn a_file_path_names_the_file() {
    assert_eq!(names("`ui/StatusIcon.tsx`"), ["StatusIcon"]);
    assert_eq!(names("`src/ui/StatusIcon.test.tsx`"), ["StatusIcon"]);
    assert_eq!(names("`tools/report`"), ["report"]);
    // A folder, and files whose names are no names in code.
    assert_eq!(names("`src/ui/`"), NOTHING);
    assert_eq!(names("`.auric/code-index.db`"), NOTHING);
    assert_eq!(names("`docs/*.md`"), NOTHING);
}

#[test]
fn a_file_name_of_an_indexed_language_names_the_file() {
    assert_eq!(names("`StatusIcon.tsx`"), ["StatusIcon"]);
    assert_eq!(names("`report.py`"), ["report"]);
    assert_eq!(names("`status-icon.tsx`"), NOTHING);
}

#[test]
fn a_call_names_what_is_called() {
    assert_eq!(names("`StatusIcon()`"), ["StatusIcon"]);
    assert_eq!(names("`sum(1, 2)`"), ["sum"]);
    assert_eq!(names("`shapes::area(circle)`"), ["area"]);
}

#[test]
fn a_path_through_modules_or_objects_names_its_last_part() {
    assert_eq!(names("`module::StatusIcon`"), ["StatusIcon"]);
    assert_eq!(names("`client.send()`"), ["send"]);
    assert_eq!(names("`tools.report.render_report`"), ["render_report"]);
    assert_eq!(names("`Shape#area`"), ["area"]);
}

#[test]
fn a_span_with_more_than_one_word_names_nothing() {
    assert_eq!(names("`const icon = StatusIcon`"), NOTHING);
    assert_eq!(names("`pnpm test:run`"), NOTHING);
    assert_eq!(names("`first second.third`"), NOTHING);
    assert_eq!(names("`fn (x)`"), NOTHING);
}

#[test]
fn what_is_not_a_name_names_nothing() {
    for span in [
        "`--release`",
        "`1.2.3`",
        "`Vec<String>`",
        "`&StatusIcon`",
        "`vec!`",
        "`StatusIcon,`",
        "` `",
        "`()`",
    ] {
        assert_eq!(names(span), NOTHING, "{span}");
    }
}

#[test]
fn spaces_around_the_name_do_not_count() {
    assert_eq!(names("`` StatusIcon ``"), ["StatusIcon"]);
}

#[test]
fn the_range_is_the_name_itself() {
    let text = "Größe: `ui/StatusIcon.tsx` and `client.send()`";
    let found = scan(text).names;
    assert_eq!(found[0].start, text.find("StatusIcon").unwrap());
    assert_eq!(found[0].len(), "StatusIcon".len());
    assert_eq!(found[1].start, text.find("send").unwrap());
}

#[test]
fn a_span_closes_with_as_many_backticks_as_opened_it() {
    assert_eq!(names("``StatusIcon`` and `Other`"), ["StatusIcon", "Other"]);
    // The single backticks belong to the span, so `inner` is not one.
    assert_eq!(names("`` `inner` `` and `Other`"), ["Other"]);
    assert_eq!(
        names("```StatusIcon``` and `Other`"),
        ["StatusIcon", "Other"]
    );
}

#[test]
fn a_span_may_run_over_a_line_break() {
    // The break is inside the first span, so it has two words. Read line by
    // line, the backticks would pair up differently and `Other` were lost.
    assert_eq!(names("see `Status\nIcon` and `Other`"), ["Other"]);
}

#[test]
fn a_backtick_without_a_partner_ends_with_its_paragraph() {
    assert_eq!(names("a ` on its own\n\n`StatusIcon` here"), ["StatusIcon"]);
}

#[test]
fn an_escaped_backtick_opens_no_span() {
    assert_eq!(names(r"a \` on its own, then `StatusIcon`"), ["StatusIcon"]);
}

// --- Fenced blocks

#[test]
fn a_fenced_block_is_not_searched() {
    let text = "```tsx\n<StatusIcon />\n`Inner`\n```\n`After`\n";
    assert_eq!(names(text), ["After"]);
    let text = "~~~\n`Inner`\n~~~\n`After`\n";
    assert_eq!(names(text), ["After"]);
}

#[test]
fn a_fence_closes_with_its_own_mark_and_at_least_its_length() {
    // Three backticks do not close four, and tildes do not close backticks.
    let text = "````\n```\n`Inner`\n~~~~\n`Inner`\n`````\n`After`\n";
    assert_eq!(names(text), ["After"]);
    // Text behind the run makes it a line of the block.
    let text = "```\n``` not the end\n`Inner`\n```\n`After`\n";
    assert_eq!(names(text), ["After"]);
}

#[test]
fn a_fence_that_never_closes_runs_to_the_end() {
    assert_eq!(names("`Before`\n\n```\n`Inner`\n\n`Inner`\n"), ["Before"]);
}

#[test]
fn a_fence_in_a_list_or_a_quote_is_a_fence() {
    let text = "- item\n\n    ```ts\n    `Inner`\n    ```\n\n> ```\n> `Inner`\n> ```\n\n`After`\n";
    assert_eq!(names(text), ["After"]);
}

#[test]
fn a_fence_ends_the_paragraph_above_it() {
    // The lone backtick finds no partner inside or behind the block.
    assert_eq!(
        names("a ` on its own\n```\ncode\n```\n`After` b ` c\n"),
        ["After"]
    );
}

// --- Links

#[test]
fn an_inline_link_gives_its_destination() {
    assert_eq!(links("See [the file](../src/sum.ts)."), ["../src/sum.ts"]);
    assert_eq!(
        links("[a](one.md) and [b](two.md#part)"),
        ["one.md", "two.md#part"]
    );
    assert_eq!(links("[a](page.md \"A title\")"), ["page.md"]);
    assert_eq!(links("[a](<my page.md>)"), ["my page.md"]);
    assert_eq!(links("![a picture](img/shot.png)"), ["img/shot.png"]);
    assert_eq!(
        links("[`StatusIcon`](src/StatusIcon.tsx)"),
        ["src/StatusIcon.tsx"]
    );
}

#[test]
fn a_reference_definition_gives_its_destination() {
    assert_eq!(
        links("See [the file][sum].\n\n[sum]: ../src/sum.ts\n"),
        ["../src/sum.ts"]
    );
    assert_eq!(
        links("   [sum]: <../src/my sum.ts> \"Title\"\n"),
        ["../src/my sum.ts"]
    );
    // A footnote is no link.
    assert_eq!(links("[^1]: page.md says so\n"), NOTHING);
}

#[test]
fn a_destination_that_cannot_be_a_project_file_is_left_out() {
    for text in [
        "[a](https://example.invalid/page.md)",
        "[a](mailto:someone@example.invalid)",
        "[a](#part)",
        "[a](//example.invalid/page.md)",
        "[a]()",
        "[site]: https://example.invalid\n",
    ] {
        assert_eq!(links(text), NOTHING, "{text}");
    }
}

#[test]
fn a_link_in_code_is_no_link() {
    assert_eq!(links("`[a](page.md)`"), NOTHING);
    assert_eq!(links("```\n[a](page.md)\n```\n"), NOTHING);
}

#[test]
fn brackets_that_are_no_link_text_give_no_link() {
    assert_eq!(links("items](page.md)"), NOTHING);
    assert_eq!(links("[a] (page.md)"), NOTHING);
    assert_eq!(links("[a][b]"), NOTHING);
}

#[test]
fn a_link_text_with_a_span_in_it_keeps_both() {
    let text = "[`StatusIcon`](src/StatusIcon.tsx)";
    assert_eq!(names(text), ["StatusIcon"]);
    assert_eq!(links(text), ["src/StatusIcon.tsx"]);
}

// --- Where a link leads

fn target(from: &str, source: &str) -> Vec<String> {
    leads_to("atlas", from, source)
}

#[test]
fn a_link_leads_to_a_file_beside_the_document() {
    assert_eq!(target("docs/overview.md", "guide.md"), ["docs/guide.md"]);
    assert_eq!(target("docs/overview.md", "./guide.md"), ["docs/guide.md"]);
    assert_eq!(
        target("docs/overview.md", "../src/ui/StatusIcon.tsx"),
        ["src/ui/StatusIcon.tsx"]
    );
}

#[test]
fn a_place_in_the_file_is_left_off() {
    assert_eq!(
        target("docs/overview.md", "../src/ui/StatusIcon.tsx#L3"),
        ["src/ui/StatusIcon.tsx"]
    );
    assert_eq!(
        target("docs/overview.md", "guide.md?plain=1"),
        ["docs/guide.md"]
    );
}

#[test]
fn a_leading_slash_starts_at_the_project_root() {
    assert_eq!(
        target("docs/overview.md", "/tools/report.py"),
        ["tools/report.py"]
    );
}

#[test]
fn a_link_that_leads_to_no_project_file_leads_nowhere() {
    let nowhere: [&str; 0] = [];
    for source in [
        "../tools/missing.py",
        // A folder.
        "../src/ui",
        // Outside the project.
        "../../outside.md",
        // Another file on a file system that tells the two apart.
        "../src/ui/statusicon.tsx",
        "",
        "#part",
    ] {
        assert_eq!(target("docs/overview.md", source), nowhere, "{source:?}");
    }
}
