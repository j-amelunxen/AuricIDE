//! The Atlas of a symbol: the file that declares it, the code files that use
//! it and the documents that mention it. The panel asks every time the caret
//! comes to rest on a name, so the Atlas is put together from what Go to
//! Declaration and Find Usages find anyway, and a document is read only when
//! the index says that it writes the name.

use super::answers::{AtlasFile, AtlasSymbol, AtlasView, CodeLocation, Usages};
use super::languages::{FileRole, LanguageSpec};
use super::navigator::{read_by_spelling, Navigator};
use super::project::Project;
use super::source_text::{read_each, Declared, SourceText};
use std::collections::HashSet;

const UNDECLARED_NAME: &str = "name";
const UNDECLARED_MEMBER: &str = "member";

impl Navigator<'_> {
    /// The Atlas of the name at `offset`: its declaration, the code files
    /// that use it and the documents that mention it. `None` when the offset
    /// is not on a name, or the file is not code.
    pub fn atlas(
        &self,
        path: &str,
        text: &str,
        offset: usize,
    ) -> Result<Option<AtlasView>, String> {
        let Some(file) = SourceText::open(path, text)? else {
            return Ok(None);
        };
        let Some((written, is_member)) = file.name_at(offset) else {
            return Ok(None);
        };
        let atlas = Atlas {
            project: self.project_of(&file),
            written,
            is_member,
            declared: self.declared(&file, offset)?,
            uses: self.uses(&file, offset)?,
        };
        Ok(Some(atlas.view()?))
    }
}

/// What is known about the name under the caret, to be laid out as a view.
struct Atlas<'a> {
    /// `None` when the answer stays inside the open file.
    project: Option<&'a Project>,
    /// The name as it stands at the caret.
    written: &'a str,
    /// It is a member there and nothing else, such as `send` in
    /// `client.send()`.
    is_member: bool,
    /// What Go to Declaration finds.
    declared: Vec<Declared>,
    /// What Find Usages finds.
    uses: Usages,
}

impl Atlas<'_> {
    fn view(self) -> Result<AtlasView, String> {
        let resolved = self.resolved();
        let declaration = resolved.map(|declared| declared.at.clone());
        let symbol = self.symbol();
        let declared_in = declaration.as_ref().map(|found| found.path.as_str());
        let (mentions, cut) = match self.project {
            Some(project) => mentions(project, &symbol.name, declared_in)?,
            None => (Vec::new(), false),
        };
        Ok(AtlasView {
            symbol,
            declaration,
            used_by: by_file(self.uses.locations),
            mentions,
            truncated: self.uses.truncated || cut,
        })
    }

    /// The one declaration the name resolves to. One found by its spelling
    /// alone is a candidate and not the answer.
    fn resolved(&self) -> Option<&Declared> {
        self.declared.iter().find(|declared| !declared.at.candidate)
    }

    fn symbol(&self) -> AtlasSymbol {
        // A file as a whole has no name of its own, and an import may have
        // given the declaration another name in the open file.
        let own_name = |declared: &&Declared| !declared.name.is_empty();
        let declared_as = self.resolved().filter(own_name);
        let name = declared_as.map_or(self.written, |declared| &declared.name);
        let undeclared = match self.is_member {
            true => UNDECLARED_MEMBER,
            false => UNDECLARED_NAME,
        };
        let described = self.resolved().or(self.declared.first());
        let kind = described.map_or(undeclared, |declared| &declared.kind);
        AtlasSymbol {
            name: name.to_string(),
            kind: kind.replace('_', " "),
        }
    }
}

/// The documents that write `name` as a name of code, each with the places.
/// A document that also links to the file the symbol is declared in is the
/// more likely to be about it, and comes first. The answer says whether more
/// documents write the name than were read.
fn mentions(
    project: &Project,
    name: &str,
    declared_in: Option<&str>,
) -> Result<(Vec<AtlasFile>, bool), String> {
    let (naming, linking) = {
        let index = project.index();
        let linking = match declared_in {
            Some(file) => index.importers_of(file)?,
            None => Vec::new(),
        };
        (index.files_using_name(name)?, linking)
    };
    let linking: HashSet<String> = linking.into_iter().map(|stored| stored.file).collect();
    let is_document = |path: &String| LanguageSpec::of_role(path, FileRole::Document).is_some();
    let mut documents: Vec<String> = naming.into_iter().filter(is_document).collect();
    // The paths come sorted, and stay so within either group.
    documents.sort_by_key(|path| !linking.contains(path));
    let (documents, cut) = read_by_spelling(documents);

    let wanted = documents.into_iter().map(|path| (path, ())).collect();
    let places = read_each(project, wanted, |document, _| {
        document.places_of_undeclared(name)
    });
    let mut files = by_file(places);
    files.sort_by_key(|file| !linking.contains(&file.path));
    Ok((files, cut))
}

/// Groups places by their file: files by path, the places of a file by line
/// and column.
fn by_file(mut places: Vec<CodeLocation>) -> Vec<AtlasFile> {
    places.sort_by(|a, b| (&a.path, a.line, a.column).cmp(&(&b.path, b.line, b.column)));
    let mut files: Vec<AtlasFile> = Vec::new();
    for place in places {
        match files.last_mut().filter(|file| file.path == place.path) {
            Some(file) => file.locations.push(place),
            None => files.push(AtlasFile {
                path: place.path.clone(),
                locations: vec![place],
            }),
        }
    }
    files
}
