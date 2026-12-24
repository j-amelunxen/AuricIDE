//! Markdown as the index reads it. A document uses the names it writes in
//! inline code spans, and it imports the project files it links to.
//!
//! Only code spans count. A symbol may be called `id` or `Panel`, and prose
//! is full of such words; a code span is where an author says "this is the
//! name from the code". A span counts when it is one reference and nothing
//! else, and then names its last part:
//!
//! - `StatusIcon` and `StatusIcon()`: the name, with or without a call.
//! - `module::StatusIcon`, `client.send()`: what stands behind the last `.`,
//!   `::` or `#`.
//! - `ui/StatusIcon.tsx`, `StatusIcon.tsx`: the file, without folders and
//!   without what follows its first dot. A file without folders is known by
//!   an extension the index reads.
//!
//! A span with a space in it (`const icon = StatusIcon`) is a piece of code,
//! not a reference, and names nothing. Neither does a fenced code block: an
//! example in a block uses names the way code does, and says nothing about
//! which of them the page is about.
//!
//! A small scanner does the reading, without a grammar. Spans and links are
//! inline syntax, which the tree-sitter grammar for Markdown parses in a
//! second pass over every paragraph, with a second grammar. The scanner knows
//! fenced blocks, paragraphs, code spans, inline links and reference
//! definitions. An indented code block is read as prose.

use super::import_resolver::{is_file_as_written, normalize, ImportResolver};
use super::{DocumentNames, LanguageSpec};
use std::collections::HashMap;
use std::ops::Range;
use std::path::{Path, PathBuf};

type ByteRange = Range<usize>;

pub(super) const fn spec() -> LanguageSpec {
    LanguageSpec::document("markdown", &["md", "mdx", "markdown"], scan, |root| {
        Box::new(LinkResolver::new(root))
    })
}

/// The names in code spans and the link destinations of a document.
fn scan(text: &str) -> DocumentNames {
    let mut found = DocumentNames::default();
    let mut fence: Option<Fence> = None;
    // A span may run over line breaks, so text is read a paragraph at a time.
    let mut paragraph: Option<ByteRange> = None;
    let mut line_start = 0;
    for line in text.split_inclusive('\n') {
        let line_range = line_start..line_start + line.len();
        line_start = line_range.end;
        let mark = Fence::at_start_of(line);
        if let Some(open) = &fence {
            if mark.is_some_and(|mark| mark.closes(open)) {
                fence = None;
            }
            continue;
        }
        if mark.is_some() || line.trim().is_empty() {
            scan_paragraph(text, paragraph.take(), &mut found);
            fence = mark;
            continue;
        }
        found.links.extend(reference_definition(text, &line_range));
        let start = paragraph.map_or(line_range.start, |paragraph| paragraph.start);
        paragraph = Some(start..line_range.end);
    }
    scan_paragraph(text, paragraph, &mut found);
    found.links.sort_by_key(|link| link.start);
    found
}

/// The run of backticks or tildes that opens or closes a fenced code block.
struct Fence {
    mark: u8,
    length: usize,
    /// Nothing but spaces behind the run, as a closing fence must have it.
    bare: bool,
}

impl Fence {
    /// A line starts a fence, behind its indentation and the marks of a
    /// quote, with three or more backticks or tildes.
    fn at_start_of(line: &str) -> Option<Self> {
        let rest = line.trim_start_matches([' ', '\t', '>']);
        let mark = rest.bytes().next().filter(|byte| b"`~".contains(byte))?;
        let length = rest.bytes().take_while(|byte| *byte == mark).count();
        let behind = &rest[length..];
        // A backtick further on makes it a code span on one line.
        let is_fence = length >= 3 && !(mark == b'`' && behind.contains('`'));
        is_fence.then(|| Self {
            mark,
            length,
            bare: behind.trim().is_empty(),
        })
    }

    fn closes(&self, open: &Fence) -> bool {
        self.bare && self.mark == open.mark && self.length >= open.length
    }
}

/// Finds the code spans and inline links of one paragraph. All marks are
/// ASCII, so the text is walked byte by byte.
fn scan_paragraph(text: &str, paragraph: Option<ByteRange>, found: &mut DocumentNames) {
    let Some(paragraph) = paragraph else {
        return;
    };
    let bytes = &text.as_bytes()[..paragraph.end];
    let mut open_brackets = 0usize;
    let mut runs: Option<BacktickRuns> = None;
    let mut at = paragraph.start;
    while at < bytes.len() {
        match bytes[at] {
            // An escaped mark is text.
            b'\\' => at += 2,
            b'`' => {
                let run = run_of_backticks(bytes, at);
                at += run;
                let runs = runs.get_or_insert_with(|| BacktickRuns::of(bytes, paragraph.start));
                // Without a closing run of the same length the backticks
                // are text.
                if let Some(close) = runs.closing(at, run) {
                    found.names.extend(name_in(text, at..close));
                    at = close + run;
                }
            }
            b'[' => {
                open_brackets += 1;
                at += 1;
            }
            b']' => {
                at += 1;
                let closes_text = open_brackets > 0;
                open_brackets = open_brackets.saturating_sub(1);
                if closes_text && bytes.get(at) == Some(&b'(') {
                    // What a destination was read from is not read again as
                    // text, so every byte of a paragraph belongs to one
                    // destination at most.
                    let (link, behind) = destination(text, at + 1..bytes.len());
                    found.links.extend(link);
                    at = behind;
                }
            }
            _ => at += 1,
        }
    }
}

fn run_of_backticks(bytes: &[u8], from: usize) -> usize {
    let run = bytes[from..].iter().take_while(|byte| **byte == b'`');
    run.count()
}

/// Where the runs of backticks of a paragraph start, by their length. The
/// run that closes a code span is looked up here: searching the text for it
/// would read a long paragraph once for every run that nothing closes.
struct BacktickRuns(HashMap<usize, Vec<usize>>);

impl BacktickRuns {
    fn of(bytes: &[u8], from: usize) -> Self {
        let mut starts: HashMap<usize, Vec<usize>> = HashMap::new();
        let mut at = from;
        while at < bytes.len() {
            let run = run_of_backticks(bytes, at);
            if run > 0 {
                starts.entry(run).or_default().push(at);
            }
            at += run.max(1);
        }
        Self(starts)
    }

    /// Where the next run of exactly `length` backticks starts.
    fn closing(&self, from: usize, length: usize) -> Option<usize> {
        let starts = self.0.get(&length)?;
        let next = starts.partition_point(|start| *start < from);
        starts.get(next).copied()
    }
}

/// The name a code span stands for, by the rule at the top of this file.
fn name_in(text: &str, span: ByteRange) -> Option<ByteRange> {
    let content = &text[span.clone()];
    let start = span.start + content.len() - content.trim_start().len();
    // A call or a signature ends the reference.
    let reference = content.trim().split('(').next()?;
    if reference.contains(char::is_whitespace) {
        return None;
    }
    let until_first_dot = |file: &str| file.find('.').unwrap_or(file.len());
    let name = if let Some(slash) = reference.rfind('/') {
        let file = &reference[slash + 1..];
        slash + 1..slash + 1 + until_first_dot(file)
    } else if LanguageSpec::for_path(reference).is_some() {
        0..until_first_dot(reference)
    } else {
        let behind = reference.rfind(['.', ':', '#']).map_or(0, |at| at + 1);
        behind..reference.len()
    };
    is_name(&reference[name.clone()]).then(|| start + name.start..start + name.end)
}

fn is_name(word: &str) -> bool {
    let starts_a_name = |first: char| first.is_alphabetic() || first == '_' || first == '$';
    let continues = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    word.starts_with(starts_a_name) && word.chars().all(continues)
}

/// The destination that starts in `rest`, where the text behind the `(` of
/// an inline link or behind the colon of a reference definition begins: up
/// to the next space or closing bracket, or what stands in angle brackets.
/// `None` for one that cannot be a file of the project. With it comes the
/// offset behind what was read as a destination, of a file or not.
fn destination(text: &str, rest: ByteRange) -> (Option<ByteRange>, usize) {
    let behind = &text[rest.clone()];
    let written = behind.trim_start_matches([' ', '\t']);
    let start = rest.start + behind.len() - written.len();
    let found = match written.strip_prefix('<') {
        // Nothing in angle brackets holds another `<`, so the search for
        // the end of one never runs over the start of the next.
        Some(bracketed) => match bracketed.find(['>', '\n', '<']) {
            Some(end) if bracketed[end..].starts_with('>') => start + 1..start + 1 + end,
            _ => return (None, start),
        },
        None => {
            let ends = |c: char| c.is_whitespace() || c == ')';
            start..start + written.find(ends).unwrap_or(written.len())
        }
    };
    let is_file = may_be_a_file(&text[found.clone()]);
    (is_file.then_some(found.clone()), found.end)
}

/// A destination with a scheme leads out of the project, one that starts
/// with `#` to a place on the same page.
fn may_be_a_file(destination: &str) -> bool {
    let scheme = destination.split_once(':').map(|(scheme, _)| scheme);
    let has_scheme = scheme.is_some_and(|scheme| {
        let continues = |c: char| c.is_ascii_alphanumeric() || "+.-".contains(c);
        scheme.starts_with(|first: char| first.is_ascii_alphabetic())
            && scheme.chars().all(continues)
    });
    let elsewhere = has_scheme || destination.starts_with('#') || destination.starts_with("//");
    !destination.is_empty() && !elsewhere
}

/// The destination of `[label]: destination` on a line of its own. A
/// footnote, `[^1]: …`, is none.
fn reference_definition(text: &str, line: &ByteRange) -> Option<ByteRange> {
    let written = &text[line.clone()];
    let label = written.trim_start_matches(' ').strip_prefix('[')?;
    let (label, _) = label.split_once("]:")?;
    if label.starts_with('^') || label.contains(['[', ']']) {
        return None;
    }
    let colon = line.start + written.find("]:")? + 2;
    destination(text, colon..line.end).0
}

/// Where a link in a document leads: to a file beside the document, or from
/// the project root when it starts with a slash. What follows `#` or `?`
/// names a place in the file and is left off.
pub struct LinkResolver {
    project_root: PathBuf,
}

impl LinkResolver {
    pub fn new(project_root: &Path) -> Self {
        Self {
            project_root: project_root.to_path_buf(),
        }
    }

    fn file_for(&self, from_file: &Path, source: &str) -> Option<PathBuf> {
        let written = source
            .split(['#', '?'])
            .next()
            .filter(|path| !path.is_empty())?;
        let target = match written.strip_prefix('/') {
            Some(from_root) => self.project_root.join(from_root),
            None => from_file.parent()?.join(written),
        };
        let target = normalize(&target);
        let in_project = target.starts_with(&self.project_root);
        (in_project && is_file_as_written(&target)).then_some(target)
    }
}

impl ImportResolver for LinkResolver {
    fn resolve(&self, from_file: &Path, source: &str) -> Vec<PathBuf> {
        self.file_for(from_file, source).into_iter().collect()
    }
}

#[cfg(test)]
#[path = "markdown_tests.rs"]
mod tests;
