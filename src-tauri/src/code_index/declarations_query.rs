//! Compiles the declarations query of a language, refuses captures and
//! settings it does not know, and runs it over a parsed file: the scopes, the
//! declared names, the uses and the members.

use std::collections::{HashMap, HashSet};
use std::ops::Range;
use tree_sitter::{Language, Node, Query, QueryCursor, QueryProperty, StreamingIterator};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ScopeKind {
    /// The file itself. It is not captured, every file has one.
    Module,
    Function,
    Class,
    /// A scope whose names are seen by the code directly in it and not from
    /// a function inside it: the body of a Python class.
    ClassBody,
    Block,
}

/// The scope a declared name goes into, seen from where the name stands.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum Placement {
    /// The scope right around the name: `let`, a parameter, an import.
    #[default]
    Innermost,
    /// One further out. A function's name stands inside the node that opens
    /// the function's scope, but it is declared for the code around it.
    Parent,
    /// The nearest function or the module, through any block: `var`.
    Function,
}

/// What a name can stand for where a language keeps types apart from values,
/// so that `total` may be a type and a parameter at once.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum Space {
    /// Either: a class, an import, and every name of a language that makes
    /// no difference.
    #[default]
    Any,
    Type,
    Value,
}

impl Space {
    /// Whether a declaration of this space can be what a use of `wanted`
    /// means, or the same thing as another declaration of `wanted`.
    pub(super) fn fits(self, wanted: Space) -> bool {
        self == wanted || self == Space::Any || wanted == Space::Any
    }
}

/// A name that a scope does not declare itself although it assigns to it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Outer {
    /// It is the one of the file's outermost scope: `global` in Python.
    Global,
    /// It is the one of the nearest scope around that has it: `nonlocal`.
    Nonlocal,
}

/// What a capture name in a query file means. The header of
/// `queries/ecma/declarations.scm` describes them for whoever writes a query.
#[derive(Clone, Copy, PartialEq)]
enum Role {
    Scope(ScopeKind),
    Declaration,
    Pattern,
    PatternName,
    Reference(Space),
    Ignore,
    Member,
    MemberDeclaration,
    MemberObject,
    MemberPath,
    Variable,
    VariableGiven,
    VariableWhere,
    Braced,
    After,
    Outer(Outer),
    /// A capture that starts with `_`: it only serves a predicate.
    Private,
}

/// What a `@declaration.<kind>` or `@member.<kind>` capture declares: the
/// part behind the first dot.
fn kind_of(capture: &str) -> &str {
    capture.split_once('.').map_or("", |(_, kind)| kind)
}

impl Role {
    fn of(capture: &str) -> Result<Self, String> {
        match capture {
            "scope.function" => Ok(Self::Scope(ScopeKind::Function)),
            "scope.class" => Ok(Self::Scope(ScopeKind::Class)),
            "scope.class_body" => Ok(Self::Scope(ScopeKind::ClassBody)),
            "scope.block" => Ok(Self::Scope(ScopeKind::Block)),
            "visible.after" => Ok(Self::After),
            "global" => Ok(Self::Outer(Outer::Global)),
            "nonlocal" => Ok(Self::Outer(Outer::Nonlocal)),
            "pattern" => Ok(Self::Pattern),
            "pattern.name" => Ok(Self::PatternName),
            "reference" => Ok(Self::Reference(Space::Value)),
            "reference.type" => Ok(Self::Reference(Space::Type)),
            "reference.braced" => Ok(Self::Braced),
            "variable" => Ok(Self::Variable),
            "variable.given" => Ok(Self::VariableGiven),
            "variable.where" => Ok(Self::VariableWhere),
            "ignore" => Ok(Self::Ignore),
            "member" => Ok(Self::Member),
            "member.object" => Ok(Self::MemberObject),
            "member.path" => Ok(Self::MemberPath),
            _ if capture.starts_with('_') => Ok(Self::Private),
            // The part behind the dot says what is declared (`variable`,
            // `import`, `method`, …). The project index stores it.
            _ if kind_of(capture).is_empty() => Err(format!("unknown capture @{capture}")),
            _ if capture.starts_with("declaration.") => Ok(Self::Declaration),
            _ if capture.starts_with("member.") => Ok(Self::MemberDeclaration),
            _ => Err(format!("unknown capture @{capture}")),
        }
    }
}

/// What a pattern states with `(#set! …)`.
#[derive(Clone, Copy, Default)]
struct Settings {
    placement: Placement,
    /// `(#set! again "use")`
    reuses: bool,
    /// `(#set! part "last")`
    last_part: bool,
    /// `(#set! space "type")`, `(#set! space "value")`
    space: Space,
    /// `(#set! also "variable")`
    also_variable: bool,
}

impl Settings {
    fn of(properties: &[QueryProperty]) -> Result<Self, String> {
        let mut settings = Self::default();
        for property in properties {
            match (&*property.key, property.value.as_deref()) {
                ("space", Some("type")) => settings.space = Space::Type,
                ("space", Some("value")) => settings.space = Space::Value,
                ("also", Some("variable")) => settings.also_variable = true,
                ("scope", Some("function")) => settings.placement = Placement::Function,
                ("scope", Some("parent")) => settings.placement = Placement::Parent,
                ("again", Some("use")) => settings.reuses = true,
                ("part", Some("last")) => settings.last_part = true,
                ("scope" | "again" | "part" | "space" | "also", value) => {
                    let value = value.unwrap_or_default();
                    return Err(format!("unknown {} {value:?}", property.key));
                }
                (key, _) => return Err(format!("unknown property {key}")),
            }
        }
        Ok(settings)
    }
}

/// The part of a path behind its last `/`: the name a Go import gets when it
/// states none.
pub(super) fn last_part(text: &str, range: Range<usize>) -> Range<usize> {
    match text[range.clone()].rfind('/') {
        Some(slash) => range.start + slash + 1..range.end,
        None => range,
    }
}

/// The names a string names between braces, as a format string does:
/// `name` in `{name}` and in `{name:>8}`. `{{name}}` is the text `{name}`,
/// and `{}`, `{0}` and `{:?}` name nothing.
fn names_in_braces(text: &str, string: Range<usize>) -> Vec<Range<usize>> {
    let content = &text[string.clone()];
    let mut names = Vec::new();
    let mut rest = content.char_indices().peekable();
    while let Some((at, letter)) = rest.next() {
        if letter != '{' {
            continue;
        }
        if rest.next_if(|(_, next)| *next == '{').is_some() {
            continue;
        }
        let start = at + 1;
        let mut end = start;
        while let Some((_, part)) = rest.next_if(|(_, part)| part.is_alphanumeric() || *part == '_')
        {
            end += part.len_utf8();
        }
        let name = &content[start..end];
        let closed = matches!(rest.peek(), Some((_, '}' | ':')));
        let is_name = name.starts_with(|first: char| first.is_alphabetic() || first == '_');
        if closed && is_name && name != "_" {
            names.push(string.start + start..string.start + end);
        }
    }
    names
}

pub(super) struct DeclaredName<'query> {
    pub range: Range<usize>,
    pub placement: Placement,
    /// `variable`, `function`, `import`, …
    pub kind: &'query str,
    /// The name is known only behind this offset: a `let` in Rust. `None`
    /// for a name that is known in its whole scope.
    pub after: Option<usize>,
    /// Where the scope has the name already, this place uses it and declares
    /// nothing: an assignment in Python, `:=` in Go.
    pub reuses: bool,
    pub space: Space,
}

/// A name that is used where it stands, and what it can stand for there.
pub(super) struct UsedName {
    pub range: Range<usize>,
    pub space: Space,
}

/// A name that belongs to an object, such as `total` in `box.total`.
pub(super) struct MemberName<'query> {
    pub range: Range<usize>,
    /// `method`, `field`, … when the member is declared here.
    pub declared_as: Option<&'query str>,
    /// The name in front of the dot, when it is a plain name.
    pub object: Option<Range<usize>>,
    /// What stands in front of it, when that is a path an import could be
    /// written with.
    pub path: Option<Range<usize>>,
}

/// What the query found in one syntax tree, as plain ranges.
#[derive(Default)]
pub(super) struct Captures<'query> {
    pub scopes: Vec<(Range<usize>, ScopeKind)>,
    pub declarations: Vec<DeclaredName<'query>>,
    /// Names that are not declared where they stand.
    pub references: Vec<UsedName>,
    pub members: Vec<MemberName<'query>>,
    /// Names a scope takes from further out, where they stand in it.
    pub outer: Vec<(Range<usize>, Outer)>,
}

/// A language's `declarations.scm`, compiled and checked.
pub(super) struct DeclarationsQuery {
    query: Query,
    /// By capture index.
    roles: Vec<Role>,
    /// By pattern index.
    settings: Vec<Settings>,
}

impl DeclarationsQuery {
    pub(super) fn compile(language: &Language, source: &str) -> Result<Self, String> {
        let query = Query::new(language, source).map_err(|error| error.to_string())?;
        let roles = query
            .capture_names()
            .iter()
            .map(|capture| Role::of(capture))
            .collect::<Result<_, _>>()?;
        let settings = (0..query.pattern_count())
            .map(|pattern| Settings::of(query.property_settings(pattern)))
            .collect::<Result<_, _>>()?;
        Ok(Self {
            query,
            roles,
            settings,
        })
    }

    pub(super) fn run(&self, root: Node<'_>, text: &str) -> Captures<'_> {
        let mut found = Found::default();
        let mut cursor = QueryCursor::new();
        let mut matches = cursor.matches(&self.query, root, text.as_bytes());
        let kinds = self.query.capture_names();
        while let Some(found_match) = matches.next() {
            let settings = self.settings[found_match.pattern_index];
            let role = |capture: &tree_sitter::QueryCapture| self.roles[capture.index as usize];
            let the = |wanted: Role| {
                let captures = found_match.captures().iter();
                let mut wanted = captures.filter(|capture| role(capture) == wanted);
                wanted.next().map(|capture| capture.node)
            };
            let (object, given, after) = (
                the(Role::MemberObject),
                the(Role::VariableGiven),
                the(Role::After),
            );
            // A path may be captured in pieces: from the first to the last.
            let pieces = found_match.captures().iter();
            let pieces = pieces.filter(|capture| role(capture) == Role::MemberPath);
            let path = pieces.fold(None, |path: Option<Range<usize>>, piece| {
                let piece = piece.node.byte_range();
                Some(match path {
                    Some(path) => path.start.min(piece.start)..path.end.max(piece.end),
                    None => piece,
                })
            });
            for capture in found_match.captures() {
                let captured = Captured {
                    node: capture.node,
                    settings,
                    kind: kind_of(kinds[capture.index as usize]),
                    object,
                    path: path.clone(),
                    given,
                    after: after.map(|node| node.end_byte()),
                };
                found.add(role(capture), captured, text);
            }
        }
        found.into_captures(text)
    }

    #[cfg(test)]
    pub(super) fn marks_names_and_scopes(&self) -> bool {
        let has = |wanted: fn(&Role) -> bool| self.roles.iter().any(wanted);
        has(|role| matches!(role, Role::Scope(_)))
            && has(|role| *role == Role::Declaration)
            && has(|role| matches!(role, Role::Reference(_)))
    }
}

/// One captured node with what its pattern says about it.
struct Captured<'tree, 'query> {
    node: Node<'tree>,
    settings: Settings,
    kind: &'query str,
    /// The `@member.object` of the same match.
    object: Option<Node<'tree>>,
    /// What the `@member.path` captures of the same match span.
    path: Option<Range<usize>>,
    /// The `@variable.given` of the same match.
    given: Option<Node<'tree>>,
    /// Where the `@visible.after` of the same match ends.
    after: Option<usize>,
}

/// How a declaring node declares the names in it.
#[derive(Clone, Copy)]
struct Declaring<'query> {
    placement: Placement,
    kind: &'query str,
    after: Option<usize>,
    reuses: bool,
    space: Space,
}

impl<'query> Declaring<'query> {
    fn name(self, range: Range<usize>) -> DeclaredName<'query> {
        DeclaredName {
            range,
            placement: self.placement,
            kind: self.kind,
            after: self.after,
            reuses: self.reuses,
            space: self.space,
        }
    }
}

/// A captured member with what the patterns that captured it know of it.
struct FoundMember<'tree, 'query> {
    node: Node<'tree>,
    declared_as: Option<&'query str>,
    object: Option<Node<'tree>>,
    path: Option<Range<usize>>,
}

/// The captured nodes of one run, by node id where they are looked up later.
#[derive(Default)]
struct Found<'tree, 'query> {
    scopes: HashMap<usize, (Range<usize>, ScopeKind)>,
    /// Nodes that declare: a name, or a pattern with names in it.
    declaring: HashMap<usize, Declaring<'query>>,
    /// Names that are a part of the node that declares them.
    parts: Vec<DeclaredName<'query>>,
    patterns: HashSet<usize>,
    pattern_names: Vec<Node<'tree>>,
    names: HashMap<usize, (Node<'tree>, Space)>,
    ignored: HashSet<usize>,
    /// Members that stay the variable they are as well.
    also_variables: HashSet<usize>,
    /// By node id, so a member that two patterns capture is kept once.
    members: HashMap<usize, FoundMember<'tree, 'query>>,
    outer: Vec<(Range<usize>, Outer)>,
    /// Names that are variables whatever else captured them, each with the
    /// text that has to be among `variable_where` for it to count, if any.
    variables: Vec<(usize, Option<Range<usize>>)>,
    variable_where: HashSet<Range<usize>>,
    /// The names between braces in the captured strings.
    braced: Vec<Range<usize>>,
}

impl<'tree, 'query> Found<'tree, 'query> {
    fn add(&mut self, role: Role, captured: Captured<'tree, 'query>, text: &str) {
        let Captured {
            node,
            settings,
            kind,
            object,
            path,
            given,
            after,
        } = captured;
        match role {
            Role::Scope(kind) => {
                self.scopes.insert(node.id(), (node.byte_range(), kind));
            }
            Role::Declaration => {
                let declaring = Declaring {
                    placement: settings.placement,
                    kind,
                    after,
                    reuses: settings.reuses,
                    space: settings.space,
                };
                if settings.last_part {
                    let part = last_part(text, node.byte_range());
                    self.parts.push(declaring.name(part));
                } else {
                    // Where two patterns declare one node, the one that says
                    // from where on the name is known is kept.
                    let known = self.declaring.entry(node.id()).or_insert(declaring);
                    if declaring.after.is_some() {
                        *known = declaring;
                    }
                }
            }
            Role::Member => {
                if settings.also_variable {
                    self.also_variables.insert(node.id());
                }
                let member = self.member(node);
                member.object = member.object.or(object);
                // Of two paths in front of one name the longer one is whole.
                let longer = |known: &Range<usize>, path: &Range<usize>| path.start < known.start;
                member.path = match (member.path.take(), path) {
                    (Some(known), Some(path)) if longer(&known, &path) => Some(path),
                    (known, path) => known.or(path),
                };
            }
            Role::MemberDeclaration => self.member(node).declared_as = Some(kind),
            Role::Outer(outer) => self.outer.push((node.byte_range(), outer)),
            Role::Variable => {
                let given = given.map(|given| given.byte_range());
                self.variables.push((node.id(), given));
            }
            Role::VariableWhere => {
                self.variable_where.insert(node.byte_range());
            }
            Role::Braced => self.braced.extend(names_in_braces(text, node.byte_range())),
            Role::MemberObject
            | Role::MemberPath
            | Role::VariableGiven
            | Role::After
            | Role::Private => {}
            Role::Pattern => {
                self.patterns.insert(node.id());
            }
            Role::PatternName => self.pattern_names.push(node),
            // A name two patterns capture is a type where one of them says so.
            Role::Reference(space) => {
                let known = self.names.entry(node.id()).or_insert((node, space));
                if space == Space::Type {
                    known.1 = space;
                }
            }
            Role::Ignore => {
                self.ignored.insert(node.id());
            }
        }
    }

    fn member(&mut self, node: Node<'tree>) -> &mut FoundMember<'tree, 'query> {
        self.members.entry(node.id()).or_insert(FoundMember {
            node,
            declared_as: None,
            object: None,
            path: None,
        })
    }

    /// The declaring node a name in a pattern belongs to: the way up from the
    /// name must lead through pattern nodes only. That keeps the default value
    /// in `{ a = b }` and a destructuring assignment `[a, b] = pair` out.
    fn declaring_pattern(&self, name: Node<'tree>) -> Option<Declaring<'query>> {
        let mut node = name;
        loop {
            node = node.parent()?;
            if !self.patterns.contains(&node.id()) {
                return None;
            }
            if let Some(declaring) = self.declaring.get(&node.id()) {
                return Some(*declaring);
            }
        }
    }

    fn into_captures(self, text: &str) -> Captures<'query> {
        let mut declared: HashMap<usize, DeclaredName> = HashMap::new();
        let mut declare = |node: Node<'tree>, declaring: Declaring<'query>| {
            if !self.ignored.contains(&node.id()) {
                declared.insert(node.id(), declaring.name(node.byte_range()));
            }
        };
        // A declaring node that is a name itself, such as a plain parameter.
        for (id, declaring) in &self.declaring {
            if let Some((name, _)) = self.names.get(id) {
                declare(*name, *declaring);
            }
        }
        for name in &self.pattern_names {
            if let Some(declaring) = self.declaring_pattern(*name) {
                declare(*name, declaring);
            }
        }

        // A name a pattern calls a variable is one, when the file has the
        // text the pattern asks for.
        let has = |given: &Range<usize>| {
            let mut places = self.variable_where.iter();
            places.any(|place| text[place.clone()] == text[given.clone()])
        };
        let variables: HashSet<usize> = self
            .variables
            .iter()
            .filter(|(_, given)| given.as_ref().is_none_or(has))
            .map(|(id, _)| *id)
            .collect();
        // A member is not a variable, whatever else captured its node, unless
        // its pattern says that it is both.
        let also_variable = |id: &usize| self.also_variables.contains(id);
        let is_member = |id: &usize| self.members.contains_key(id) && !variables.contains(id);
        let is_reference = |id: &usize| {
            !declared.contains_key(id)
                && !self.ignored.contains(id)
                && (!is_member(id) || also_variable(id))
        };
        let braced = self.braced.into_iter().map(|range| UsedName {
            range,
            space: Space::Value,
        });
        let references = self
            .names
            .iter()
            .filter(|(id, _)| is_reference(id))
            .map(|(_, (name, space))| UsedName {
                range: name.byte_range(),
                space: *space,
            })
            .chain(braced)
            .collect();
        // A member that is declared here has nothing in front of it that
        // would say whose it is.
        let members = self
            .members
            .values()
            // The last name of an import path is the name the import
            // declares, and no use of a member.
            .filter(|member| {
                let id = member.node.id();
                let used = !declared.contains_key(&id) || also_variable(&id);
                member.declared_as.is_some() || (used && !variables.contains(&id))
            })
            .map(|member| MemberName {
                range: member.node.byte_range(),
                declared_as: member.declared_as,
                object: member
                    .object
                    .filter(|_| member.declared_as.is_none())
                    .filter(|object| {
                        is_reference(&object.id()) && self.names.contains_key(&object.id())
                    })
                    .map(|object| object.byte_range()),
                path: member.path.clone().filter(|_| member.declared_as.is_none()),
            })
            .collect();
        let mut declarations: Vec<DeclaredName> = declared.into_values().collect();
        declarations.extend(self.parts);
        Captures {
            scopes: self.scopes.into_values().collect(),
            declarations,
            references,
            members,
            outer: self.outer,
        }
    }
}

#[cfg(test)]
#[path = "declarations_query_tests.rs"]
mod tests;
