//! The answers of the commands as they go to the frontend. Their twins are
//! in `src/lib/codeNavigation/types.ts`; both sides read the examples in
//! `contract.fixtures.json`.

use serde::{Deserialize, Serialize};

/// A stretch of the text in UTF-16 units, end exclusive.
#[derive(Debug, PartialEq, Serialize)]
pub struct OffsetRange {
    pub from: usize,
    pub to: usize,
}

/// Every place in the open file that means the same name.
#[derive(Debug, PartialEq, Serialize)]
pub struct Occurrences {
    /// In file order, the declaration included.
    pub ranges: Vec<OffsetRange>,
    /// The first declaration. `None` for a name declared outside the file.
    pub declaration: Option<OffsetRange>,
}

/// A place in a file: one-based line and column, column and length in UTF-16
/// units. `line_text` is cut like a Find in Files result, so a row of either
/// list looks the same.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeLocation {
    pub path: String,
    pub line: usize,
    pub column: usize,
    pub length: usize,
    pub line_text: String,
    /// Found by the spelling of the name alone: a member, or a name whose
    /// import could not be followed. Left out of the answer when it is not set.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub candidate: bool,
}

/// Where a name is used, its declaration left out.
#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Usages {
    /// By path, then by line and column.
    pub locations: Vec<CodeLocation>,
    /// More files spell the name than are read for one answer, so places are
    /// missing. Left out of the answer when it is not set.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
}

/// The surroundings of one symbol, as the Atlas panel draws them.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AtlasView {
    pub symbol: AtlasSymbol,
    /// The one place the name resolves to. `None` when declarations were
    /// found by the spelling of the name alone, or not at all.
    pub declaration: Option<CodeLocation>,
    /// The code files that use the symbol, by path. The open file is among
    /// them as the editor has it. An import line is no use.
    pub used_by: Vec<AtlasFile>,
    /// The documents that write the name in a code span. Those that link to
    /// the declaring file as well come first.
    pub mentions: Vec<AtlasFile>,
    /// More files use or mention the name than are read for one answer, so
    /// one of the two lists is not complete. Left out of the answer when it
    /// is not set.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct AtlasSymbol {
    /// The name the declaration has, which an import may have changed.
    pub name: String,
    /// What the declaration declares, as a short word: `function`, `class`,
    /// `method`, `type parameter`. `module` for a file as a whole, `name` or
    /// `member` when no declaration is known.
    pub kind: String,
}

/// A file with its places, by line and column.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct AtlasFile {
    pub path: String,
    pub locations: Vec<CodeLocation>,
}
