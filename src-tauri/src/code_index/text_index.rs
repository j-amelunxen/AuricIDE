//! From byte offsets to what the editor counts and back: UTF-16 offsets,
//! lines and columns.

use std::ops::Range;

/// Translates between byte offsets and the editor's way of counting: UTF-16
/// offsets, one-based lines, and columns in UTF-16 units.
pub struct TextIndex<'a> {
    text: &'a str,
    lines: Vec<LineStart>,
    /// In plain ASCII a byte is a UTF-16 unit and nothing has to be counted.
    ascii: bool,
}

#[derive(Clone, Copy)]
struct LineStart {
    byte: usize,
    utf16: usize,
}

/// A place in the text the way the editor counts it.
#[derive(Debug, PartialEq)]
pub struct LinePosition<'a> {
    pub line: usize,
    pub column: usize,
    pub length: usize,
    /// The whole line, without its line break.
    pub line_text: &'a str,
}

impl<'a> TextIndex<'a> {
    pub fn new(text: &'a str) -> Self {
        let mut lines = vec![LineStart { byte: 0, utf16: 0 }];
        let mut utf16 = 0;
        for (byte, character) in text.char_indices() {
            utf16 += character.len_utf16();
            if character == '\n' {
                lines.push(LineStart {
                    byte: byte + 1,
                    utf16,
                });
            }
        }
        Self {
            text,
            lines,
            ascii: utf16 == text.len(),
        }
    }

    /// The byte offset of a UTF-16 offset, `None` when it lies behind the end
    /// of the text. An offset between the two halves of a surrogate pair means
    /// the start of that character.
    pub fn byte_offset(&self, utf16_offset: usize) -> Option<usize> {
        if self.ascii {
            return (utf16_offset <= self.text.len()).then_some(utf16_offset);
        }
        let line = self.lines[self
            .lines
            .partition_point(|line| line.utf16 <= utf16_offset)
            - 1];
        let mut utf16 = line.utf16;
        for (byte, character) in self.text[line.byte..].char_indices() {
            let next = utf16 + character.len_utf16();
            if next > utf16_offset {
                return Some(line.byte + byte);
            }
            utf16 = next;
        }
        (utf16 == utf16_offset).then_some(self.text.len())
    }

    pub fn utf16_offset(&self, byte_offset: usize) -> usize {
        if self.ascii {
            return byte_offset;
        }
        let line = self.line_at(byte_offset);
        line.utf16 + utf16_len(&self.text[line.byte..byte_offset])
    }

    pub fn position(&self, range: &Range<usize>) -> LinePosition<'a> {
        let line_index = self.line_index_at(range.start);
        let line = self.lines[line_index];
        let line_end = self
            .lines
            .get(line_index + 1)
            .map_or(self.text.len(), |next| next.byte);
        let text: &'a str = self.text;
        LinePosition {
            line: line_index + 1,
            column: utf16_len(&text[line.byte..range.start]) + 1,
            length: utf16_len(&text[range.clone()]),
            line_text: text[line.byte..line_end].trim_end_matches(['\n', '\r']),
        }
    }

    fn line_index_at(&self, byte_offset: usize) -> usize {
        self.lines.partition_point(|line| line.byte <= byte_offset) - 1
    }

    fn line_at(&self, byte_offset: usize) -> LineStart {
        self.lines[self.line_index_at(byte_offset)]
    }
}

fn utf16_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

#[cfg(test)]
#[path = "text_index_tests.rs"]
mod tests;
