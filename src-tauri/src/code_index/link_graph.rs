//! Follows names through the index: from a name a file exports to the
//! declaration behind it, and from a declaration to the files that import
//! it. Every function reads the index it is handed and nothing else, so the
//! caller takes the lock once for a whole walk.

use super::imports_query::{DEFAULT_EXPORT, WHOLE_FILE};
use super::symbol_index::{LinkRow, StoredDeclaration, StoredLink, SymbolIndex};
use std::collections::{BTreeMap, BTreeSet, HashSet};

/// How a file refers to a symbol.
#[derive(Debug, PartialEq)]
pub(super) enum Use {
    /// By the name it has in its own file.
    Own(String),
    /// By a name it knows without an import, because it shares its names
    /// with the file that declares it: another file of a Go package.
    Shared(String),
    /// By the local name of an import from `source`.
    Imported { local: String, source: String },
    /// As a member of a file imported as a whole from `source`: `shapes.Disc`.
    Member {
        object: String,
        source: String,
        name: String,
    },
    /// Behind a path that leads to the file: `crate::shapes::SIDES`.
    Path { source: String, name: String },
    /// By a name the file does not declare, while it takes in every name of
    /// a file that has the symbol under this one: `use super::*`. The name
    /// may as well come from somewhere else, so such a place is a candidate.
    TakenWhole(String),
    /// By the local name of an import from `source` that leads to no file of
    /// the project and asks for a name the symbol is exported by. Whether it
    /// means the symbol is not known, so such a place is a candidate.
    LeadingNowhere { local: String, source: String },
}

impl Use {
    /// Whether the place is known to mean the symbol.
    pub(super) fn is_sure(&self) -> bool {
        !matches!(self, Self::TakenWhole(_) | Self::LeadingNowhere { .. })
    }
}

/// A file that has a symbol under a name.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(super) struct Holder {
    pub(super) file: String,
    pub(super) name: String,
    /// Other files can import the name from this file. A file that only
    /// imported the name hands it to the files that take in all of its
    /// names, and to no one else.
    pub(super) gives_out: bool,
}

impl Holder {
    fn new(file: &str, name: String, gives_out: bool) -> Self {
        Self {
            file: file.to_string(),
            name,
            gives_out,
        }
    }
}

/// Who uses a symbol, as far as the index knows.
pub(super) struct Users {
    /// Each file with the ways it refers to the symbol.
    pub(super) by_file: BTreeMap<String, Vec<Use>>,
    /// Every file the symbol can be taken from, with its name there.
    pub(super) holders: HashSet<Holder>,
}

/// The declarations a file exports under `name`, wherever they stand: a
/// name the file passes on is followed to the file that declares it.
pub(super) fn exported(
    index: &SymbolIndex,
    file: &str,
    name: &str,
) -> Result<Vec<StoredDeclaration>, String> {
    let mut visited = HashSet::new();
    exported_from(index, file, name, &mut visited)
}

/// The names a top-level declaration of a file can be imported by.
pub(super) fn exported_names(
    index: &SymbolIndex,
    file: &str,
    name: &str,
) -> Result<Vec<String>, String> {
    let declared = index.declarations_in(file, name)?;
    let own = declared
        .iter()
        .any(|found| found.declaration.exported && !found.declaration.member);
    let renamed = own_exports(index, file)?
        .into_iter()
        .filter(|export| export.link.imported_name == name)
        .filter_map(|export| export.link.exported_name);
    let own = own.then(|| name.to_string());
    Ok(own.into_iter().chain(renamed).collect())
}

/// The way a link refers to the name a holder has, when the link leads to
/// that file and uses the name. This is the one place that says which links
/// are uses: the rows the index stores of a file on disk and the rows made
/// from the editor's text are both read here.
pub(super) fn uses_by(link: &LinkRow, holder: &Holder) -> Option<Use> {
    if link.target_file.as_deref() != Some(holder.file.as_str()) {
        return None;
    }
    let source = link.source.clone();
    let name = &holder.name;
    let name_is_imported = link.imported_name == *name;
    let whole_file = link.imported_name == WHOLE_FILE;
    match (&link.local_name, &link.exported_name) {
        (None, None) if whole_file => Some(Use::TakenWhole(name.clone())),
        _ if !holder.gives_out => None,
        (Some(local), _) if name_is_imported => Some(Use::Imported {
            local: local.clone(),
            source,
        }),
        (Some(object), _) if whole_file => Some(Use::Member {
            object: object.clone(),
            source,
            name: name.clone(),
        }),
        (None, None) if name_is_imported => Some(Use::Path {
            source,
            name: name.clone(),
        }),
        _ => None,
    }
}

/// The way a link refers to a symbol when it leads to no file of the
/// project: it imports one of the names the symbol is exported by. A default
/// import says nothing about the name, so it counts when this file calls it
/// what the symbol is called.
pub(super) fn use_leading_nowhere(link: &LinkRow, users: &Users, own_name: &str) -> Option<Use> {
    let local = link.local_name.as_ref()?;
    if link.target_file.is_some() || link.imported_name == WHOLE_FILE {
        return None;
    }
    let by_default = link.imported_name == DEFAULT_EXPORT;
    let asked_for = |holder: &&Holder| holder.gives_out && holder.name == link.imported_name;
    users.holders.iter().find(asked_for)?;
    (!by_default || local == own_name).then(|| Use::LeadingNowhere {
        local: local.clone(),
        source: link.source.clone(),
    })
}

/// The files with an import that leads to no file of the project and asks
/// for a name the symbol is exported by, each with that import as a use.
pub(super) fn users_leading_nowhere(
    index: &SymbolIndex,
    users: &Users,
    own_name: &str,
) -> Result<BTreeMap<String, Vec<Use>>, String> {
    let given_out = users.holders.iter().filter(|holder| holder.gives_out);
    let names: BTreeSet<&str> = given_out.map(|holder| holder.name.as_str()).collect();
    let mut found: BTreeMap<String, Vec<Use>> = BTreeMap::new();
    for name in names {
        for stored in index.imports_leading_nowhere(name)? {
            if let Some(used) = use_leading_nowhere(&stored.link, users, own_name) {
                found.entry(stored.file).or_default().push(used);
            }
        }
    }
    Ok(found)
}

/// The files that import a declaration of `file` under one of the names it
/// is exported by, each with the ways it refers to it. A name that an
/// importing file passes on is followed to the files that import it there,
/// and a name a file has is followed to the files that take in all of its
/// names.
pub(super) fn users_of(
    index: &SymbolIndex,
    file: &str,
    exported_names: Vec<String>,
) -> Result<Users, String> {
    let mut users: BTreeMap<String, Vec<Use>> = BTreeMap::new();
    let mut holders = HashSet::new();
    let mut open: Vec<Holder> = exported_names
        .into_iter()
        .map(|name| Holder::new(file, name, true))
        .collect();
    while let Some(held) = open.pop() {
        if !holders.insert(held.clone()) {
            continue;
        }
        let links = match held.gives_out {
            true => index.importers_of(&held.file)?,
            false => index.takers_of_every_name(&held.file)?,
        };
        for stored in links {
            let StoredLink {
                file: importer,
                link,
                ..
            } = stored;
            match uses_by(&link, &held) {
                // A file that takes in its own names uses them as its own.
                Some(Use::TakenWhole(_)) if importer == held.file => {}
                Some(used) => {
                    open.extend(held_through(index, &importer, &used)?);
                    users.entry(importer).or_default().push(used);
                }
                None => open.extend(passed_on(link, &held, &importer)),
            }
        }
    }
    Ok(Users {
        by_file: users,
        holders,
    })
}

/// The names a file has because of one use of the symbol: a file that
/// imports the name may pass it on itself, and whatever name it has, it has
/// for the files that take in all of its names.
fn held_through(index: &SymbolIndex, file: &str, used: &Use) -> Result<Vec<Holder>, String> {
    match used {
        Use::Imported { local, .. } => {
            let passed_on = own_exports(index, file)?
                .into_iter()
                .filter(|export| export.link.imported_name == *local)
                .filter_map(|export| export.link.exported_name);
            let mut held: Vec<Holder> = passed_on
                .map(|name| Holder::new(file, name, true))
                .collect();
            held.push(Holder::new(file, local.clone(), false));
            Ok(held)
        }
        Use::TakenWhole(name) => Ok(vec![Holder::new(file, name.clone(), false)]),
        _ => Ok(Vec::new()),
    }
}

/// The name a link gives to the files that import from `importer`, when it
/// passes the held name on without using it: `export { sum as add } from`,
/// or `export * from`, which passes on every name but the default export.
fn passed_on(link: LinkRow, held: &Holder, importer: &str) -> Option<Holder> {
    if !held.gives_out || link.local_name.is_some() {
        return None;
    }
    let passed_on = link.exported_name?;
    if link.imported_name == held.name {
        return (importer != held.file).then(|| Holder::new(importer, passed_on, true));
    }
    let every_name = link.imported_name == WHOLE_FILE && passed_on == WHOLE_FILE;
    (every_name && held.name != DEFAULT_EXPORT)
        .then(|| Holder::new(importer, held.name.clone(), true))
}

/// The exports of a file that name something of the file itself:
/// `export { sum as add }`, `export default sum`.
fn own_exports(index: &SymbolIndex, file: &str) -> Result<Vec<StoredLink>, String> {
    let links = index.links_of(file)?.into_iter();
    Ok(links
        .filter(|stored| stored.link.target_file.as_deref() == Some(file))
        .collect())
}

fn exported_from(
    index: &SymbolIndex,
    file: &str,
    name: &str,
    visited: &mut HashSet<(String, String)>,
) -> Result<Vec<StoredDeclaration>, String> {
    // Files may pass names on in a circle.
    if !visited.insert((file.to_string(), name.to_string())) {
        return Ok(Vec::new());
    }
    let links = index.links_of(file)?;
    let exports = || {
        links
            .iter()
            .filter(|stored| stored.link.exported_name.is_some())
    };

    // Exported under this name: its own declaration, or a name passed on.
    for stored in exports().filter(|stored| stored.link.exported_name.as_deref() == Some(name)) {
        let found = follow(index, file, stored, &links, visited)?;
        if !found.is_empty() {
            return Ok(found);
        }
    }
    let own: Vec<StoredDeclaration> = index
        .declarations_in(file, name)?
        .into_iter()
        .filter(|found| found.declaration.exported && !found.declaration.member)
        .collect();
    if !own.is_empty() || name == DEFAULT_EXPORT {
        return Ok(own);
    }
    // `export * from` passes every name on but the default export.
    let passing_all = exports()
        .filter(|stored| stored.link.exported_name.as_deref() == Some(WHOLE_FILE))
        .filter_map(|stored| stored.link.target_file.as_deref());
    for target in passing_all {
        let found = exported_from(index, target, name, visited)?;
        if !found.is_empty() {
            return Ok(found);
        }
    }
    Ok(Vec::new())
}

/// Where one export of `file` leads.
fn follow(
    index: &SymbolIndex,
    file: &str,
    export: &StoredLink,
    links: &[StoredLink],
    visited: &mut HashSet<(String, String)>,
) -> Result<Vec<StoredDeclaration>, String> {
    let Some(target) = export.link.target_file.as_deref() else {
        return Ok(Vec::new());
    };
    let name = export.link.imported_name.as_str();
    if target != file {
        return exported_from(index, target, name, visited);
    }
    // A name of the file itself: declared here, or imported and passed on.
    let declared: Vec<StoredDeclaration> = index
        .declarations_in(file, name)?
        .into_iter()
        .filter(|found| !found.declaration.member)
        .collect();
    if !declared.is_empty() {
        return Ok(declared);
    }
    let imported = links
        .iter()
        .filter(|stored| stored.link.local_name.as_deref() == Some(name))
        .filter_map(|stored| Some((stored.link.target_file.as_deref()?, &stored.link)));
    for (target, link) in imported {
        let found = exported_from(index, target, &link.imported_name, visited)?;
        if !found.is_empty() {
            return Ok(found);
        }
    }
    Ok(Vec::new())
}
