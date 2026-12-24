use super::{LinePosition, TextIndex};

// "// " is three bytes and three units; the emoji is four bytes and two units.
const TEXT: &str = "// 🙂\nconst total = 1;\r\nlast";

fn range_of(text: &str, word: &str) -> std::ops::Range<usize> {
    let start = text.find(word).expect("word is in the text");
    start..start + word.len()
}

#[test]
fn utf16_offsets_become_byte_offsets() {
    let index = TextIndex::new(TEXT);
    assert_eq!(index.byte_offset(0), Some(0));
    assert_eq!(index.byte_offset(3), Some(3));
    assert_eq!(index.byte_offset(5), Some(7));
    assert_eq!(index.byte_offset(12), Some(14));
    assert_eq!(&TEXT[14..19], "total");
}

#[test]
fn an_offset_inside_a_surrogate_pair_means_the_start_of_its_character() {
    assert_eq!(TextIndex::new(TEXT).byte_offset(4), Some(3));
}

#[test]
fn the_end_of_the_text_is_an_offset_and_anything_past_it_is_not() {
    let index = TextIndex::new(TEXT);
    let units = TEXT.encode_utf16().count();
    assert_eq!(index.byte_offset(units), Some(TEXT.len()));
    assert_eq!(index.byte_offset(units + 1), None);
}

#[test]
fn byte_offsets_become_utf16_offsets() {
    let index = TextIndex::new(TEXT);
    assert_eq!(index.utf16_offset(0), 0);
    assert_eq!(index.utf16_offset(7), 5);
    assert_eq!(index.utf16_offset(14), 12);
    assert_eq!(index.utf16_offset(TEXT.len()), TEXT.encode_utf16().count());
}

#[test]
fn a_position_has_a_one_based_line_and_column() {
    let index = TextIndex::new(TEXT);
    assert_eq!(
        index.position(&range_of(TEXT, "total")),
        LinePosition {
            line: 2,
            column: 7,
            length: 5,
            line_text: "const total = 1;",
        }
    );
}

#[test]
fn columns_and_lengths_count_utf16_units() {
    let text = "const a = '🙂🙂'; done()";
    let index = TextIndex::new(text);
    let position = index.position(&range_of(text, "done"));
    assert_eq!(
        (position.line, position.column, position.length),
        (1, 19, 4)
    );
    assert_eq!(index.position(&range_of(text, "🙂🙂")).length, 4);
}

#[test]
fn the_last_line_needs_no_line_break() {
    let index = TextIndex::new(TEXT);
    assert_eq!(
        index.position(&range_of(TEXT, "last")),
        LinePosition {
            line: 3,
            column: 1,
            length: 4,
            line_text: "last",
        }
    );
}

#[test]
fn plain_ascii_text_keeps_its_offsets() {
    let text = "let a = 1;\nlet b = a;\n";
    let index = TextIndex::new(text);
    assert_eq!(index.byte_offset(19), Some(19));
    assert_eq!(index.utf16_offset(19), 19);
    assert_eq!(index.byte_offset(text.len() + 1), None);
    let position = index.position(&(19..20));
    assert_eq!(
        (position.line, position.column, position.line_text),
        (2, 9, "let b = a;")
    );
}
