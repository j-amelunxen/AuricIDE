//! Which declaration a name means inside one file. The declarations query
//! says where scopes open, which names they declare and which names are
//! used; this resolves each use to the nearest declaration on its way out to
//! the top of the file. Plain ranges in, bindings out.

use super::declarations_query::{Captures, DeclaredName, Outer, Placement, ScopeKind, Space};
use std::collections::HashMap;
use std::ops::Range;

/// One variable, function, type or other name, and every place in the file
/// that means it.
#[derive(Debug, Default)]
pub struct Binding {
    /// Where the name is declared. Empty when it comes from outside the file,
    /// more than one entry when declarations merge, as overloads do.
    pub declarations: Vec<Range<usize>>,
    pub references: Vec<Range<usize>>,
    /// What the first declaration declares: `variable`, `parameter`,
    /// `function`, … Empty for a name from outside the file.
    pub kind: String,
}

impl Binding {
    /// Declarations and references together, in file order.
    pub fn occurrences(&self) -> Vec<Range<usize>> {
        let mut all: Vec<Range<usize>> = self
            .declarations
            .iter()
            .chain(&self.references)
            .cloned()
            .collect();
        all.sort_by_key(|range| range.start);
        all
    }
}

/// A declaration in the outermost scope of a file: what other files can
/// reach, by import or by name.
#[derive(Debug, PartialEq)]
pub struct TopLevel {
    /// Where the name stands. For a default export without a name it is the
    /// `default` keyword.
    pub range: Range<usize>,
    /// `function`, `class`, `import`, … as the query file calls it.
    pub kind: String,
    /// Other files can import it under its own name.
    pub exported: bool,
}

/// The names of one file, each bound to what it means.
pub(super) struct Bound {
    pub(super) bindings: Vec<Binding>,
    /// Every name in the file in file order, with the index of its binding.
    pub(super) places: Vec<(Range<usize>, usize)>,
    /// By binding: declared at the top of the file, or not in the file at all.
    pub(super) reachable: Vec<bool>,
    /// In file order.
    pub(super) top_level: Vec<TopLevel>,
}

/// Binds the names the query captured: takes the scopes, the declarations,
/// the uses and the names taken from further out, and leaves the members.
pub(super) fn bind(text: &str, captures: &mut Captures) -> Bound {
    let mut names = Names {
        text,
        scopes: ScopeTree::build(text.len(), std::mem::take(&mut captures.scopes)),
        bindings: Vec::new(),
        places: Vec::new(),
        reachable: Vec::new(),
        top_level: Vec::new(),
    };

    // Declarations first: a name may be used above the line that declares
    // it. A name a scope takes from further out waits until the scopes
    // around it have declared theirs.
    captures.outer.sort_by_key(|(range, _)| range.start);
    let outer = std::mem::take(&mut captures.outer);
    let taken = names.take_from_the_file(&outer);
    let mut declarations = std::mem::take(&mut captures.declarations);
    declarations.sort_by_key(|declared| declared.range.start);
    let (waiting, ready): (Vec<_>, Vec<_>) = declarations
        .into_iter()
        .partition(|declared| taken.contains(&names.place_of(declared)));
    ready
        .into_iter()
        .for_each(|declared| names.declare(declared));
    names.take_from_around(&outer);
    waiting
        .into_iter()
        .for_each(|declared| names.declare(declared));

    // A name no scope declares comes from outside the file. All its uses
    // mean the same thing, so they share one binding without a declaration.
    let mut from_outside: HashMap<&str, usize> = HashMap::new();
    let mut references = std::mem::take(&mut captures.references);
    references.sort_by_key(|used| used.range.start);
    for used in references {
        let reference = used.range;
        let name = &text[reference.clone()];
        let scope = names.scopes.innermost(&reference);
        let binding = names
            .scopes
            .lookup(scope, name, reference.start, used.space)
            .unwrap_or_else(|| {
                *from_outside
                    .entry(name)
                    .or_insert_with(|| names.new_binding(true))
            });
        names.bindings[binding].references.push(reference.clone());
        names.places.push((reference, binding));
    }

    names.places.sort_by_key(|(range, _)| range.start);
    Bound {
        bindings: names.bindings,
        places: names.places,
        reachable: names.reachable,
        top_level: names.top_level,
    }
}

const MODULE_SCOPE: usize = 0;

/// The bindings of a file while they are put together.
struct Names<'text> {
    text: &'text str,
    scopes: ScopeTree<'text>,
    bindings: Vec<Binding>,
    /// Every name in the file with the index of its binding.
    places: Vec<(Range<usize>, usize)>,
    /// By binding: it belongs to the outermost scope, or comes from outside.
    reachable: Vec<bool>,
    top_level: Vec<TopLevel>,
}

impl<'text> Names<'text> {
    fn new_binding(&mut self, reachable: bool) -> usize {
        self.bindings.push(Binding::default());
        self.reachable.push(reachable);
        self.bindings.len() - 1
    }

    /// The scope a declaration goes into, and its name.
    fn place_of(&self, declared: &DeclaredName) -> (usize, &'text str) {
        let scope = self.scopes.scope_for(&declared.range, declared.placement);
        (scope, &self.text[declared.range.clone()])
    }

    fn declare(&mut self, declared: DeclaredName) {
        let (scope, name) = self.place_of(&declared);
        let from = declared.after.unwrap_or(0);
        let known = self.scopes.scopes[scope].names.get(name);
        let known = known.map_or(&[][..], Vec::as_slice);
        // A name that is known in the whole scope is one variable however
        // often it is declared there, as overloads are. One that starts at
        // its line is a new variable each time, unless it says otherwise.
        // A type and a value of one name are two things.
        let joined = if declared.reuses {
            known.last()
        } else if declared.after.is_none() {
            let whole = known.iter().filter(|known| known.from == 0);
            whole
                .into_iter()
                .find(|known| known.space.fits(declared.space))
        } else {
            None
        };
        let joined = joined.map(|known| known.binding);
        let binding = joined.unwrap_or_else(|| {
            let binding = self.new_binding(scope == MODULE_SCOPE);
            let known = Known {
                from,
                binding,
                space: declared.space,
            };
            let names = &mut self.scopes.scopes[scope].names;
            names.entry(name).or_default().push(known);
            binding
        });
        let uses =
            declared.reuses && joined.is_some() && !self.bindings[binding].declarations.is_empty();
        if uses {
            self.bindings[binding]
                .references
                .push(declared.range.clone());
        } else {
            if self.reachable[binding] {
                self.top_level.push(TopLevel {
                    range: declared.range.clone(),
                    kind: declared.kind.to_string(),
                    exported: false,
                });
            }
            let known = &mut self.bindings[binding];
            if known.declarations.is_empty() {
                known.kind = declared.kind.to_string();
            }
            known.declarations.push(declared.range.clone());
        }
        self.places.push((declared.range, binding));
    }

    /// Gives every scope that takes a name from the outermost scope the
    /// binding of that scope. Returns every (scope, name) that takes its name
    /// from somewhere else, of either kind.
    fn take_from_the_file(&mut self, outer: &[(Range<usize>, Outer)]) -> Vec<(usize, &'text str)> {
        let mut taken = Vec::new();
        for (range, kind) in outer {
            let scope = self.scopes.innermost(range);
            let name = &self.text[range.clone()];
            if scope == MODULE_SCOPE {
                continue;
            }
            if *kind == Outer::Global {
                let binding = match self.scopes.scopes[MODULE_SCOPE].names.get(name) {
                    Some(known) => known[0].binding,
                    None => {
                        let binding = self.new_binding(true);
                        let known = vec![Known::everywhere(binding)];
                        self.scopes.scopes[MODULE_SCOPE].names.insert(name, known);
                        binding
                    }
                };
                let known = vec![Known::everywhere(binding)];
                self.scopes.scopes[scope].names.insert(name, known);
            } else {
                taken.push((scope, name));
            }
        }
        taken
    }

    /// Gives every scope that takes a name from a scope around it the binding
    /// found there. The scopes around have declared their names by now.
    fn take_from_around(&mut self, outer: &[(Range<usize>, Outer)]) {
        let around = outer.iter().filter(|(_, kind)| *kind == Outer::Nonlocal);
        for (range, _) in around {
            let scope = self.scopes.innermost(range);
            let name = &self.text[range.clone()];
            let parent = self.scopes.scopes[scope].parent;
            let found = self
                .scopes
                .lookup_from(parent, name, usize::MAX, true, Space::Any);
            if let Some(binding) = found {
                let known = vec![Known::everywhere(binding)];
                self.scopes.scopes[scope].names.insert(name, known);
            }
        }
    }
}

/// A name a scope knows: from which offset on, and as which binding.
#[derive(Clone, Copy)]
struct Known {
    /// 0 for a name that is known in the whole scope.
    from: usize,
    binding: usize,
    space: Space,
}

impl Known {
    fn everywhere(binding: usize) -> Self {
        Self {
            from: 0,
            binding,
            space: Space::Any,
        }
    }
}

struct Scope<'text> {
    range: Range<usize>,
    kind: ScopeKind,
    parent: Option<usize>,
    /// The names declared here. A name can be declared again further down,
    /// as `let` does in Rust; the entries are in file order.
    names: HashMap<&'text str, Vec<Known>>,
}

/// The scopes of a file. They nest, and they are kept in file order with the
/// module scope first.
struct ScopeTree<'text> {
    scopes: Vec<Scope<'text>>,
}

impl<'text> ScopeTree<'text> {
    fn build(text_len: usize, mut captured: Vec<(Range<usize>, ScopeKind)>) -> Self {
        // Outer before inner where two scopes start at the same place.
        captured.sort_by_key(|(range, _)| (range.start, std::cmp::Reverse(range.end)));
        let module = (0..text_len, ScopeKind::Module);
        let mut scopes: Vec<Scope> = Vec::with_capacity(captured.len() + 1);
        let mut open: Vec<usize> = Vec::new();
        for (range, kind) in std::iter::once(module).chain(captured) {
            while open
                .last()
                .is_some_and(|outer| scopes[*outer].range.end < range.end)
            {
                open.pop();
            }
            scopes.push(Scope {
                range,
                kind,
                parent: open.last().copied(),
                names: HashMap::new(),
            });
            open.push(scopes.len() - 1);
        }
        Self { scopes }
    }

    /// The smallest scope a range lies in.
    fn innermost(&self, range: &Range<usize>) -> usize {
        // The last scope that starts at or before the range either holds it or
        // has closed already, and then one of its ancestors holds it.
        let after = self
            .scopes
            .partition_point(|scope| scope.range.start <= range.start);
        let mut scope = after.saturating_sub(1);
        while self.scopes[scope].range.end < range.end {
            match self.scopes[scope].parent {
                Some(parent) => scope = parent,
                None => break,
            }
        }
        scope
    }

    fn scope_for(&self, name: &Range<usize>, placement: Placement) -> usize {
        let innermost = self.innermost(name);
        match placement {
            Placement::Innermost => innermost,
            Placement::Parent => self.scopes[innermost].parent.unwrap_or(innermost),
            Placement::Function => {
                let mut scope = innermost;
                while !matches!(
                    self.scopes[scope].kind,
                    ScopeKind::Function | ScopeKind::Module | ScopeKind::ClassBody
                ) {
                    match self.scopes[scope].parent {
                        Some(parent) => scope = parent,
                        None => break,
                    }
                }
                scope
            }
        }
    }

    /// The binding a name means when it is used at the offset `at` in
    /// `scope`: the nearest declaration on the way out to the module that is
    /// known there. Where a type and a value have the name, the one that can
    /// stand at the place is meant, however far out it is declared.
    fn lookup(&self, scope: usize, name: &str, at: usize, space: Space) -> Option<usize> {
        let found = self.lookup_from(Some(scope), name, at, false, space);
        found.or_else(|| self.lookup_from(Some(scope), name, at, false, Space::Any))
    }

    /// The same, started at a scope that may already lie outside a function
    /// the name is used in.
    fn lookup_from(
        &self,
        scope: Option<usize>,
        name: &str,
        at: usize,
        mut inside_function: bool,
        space: Space,
    ) -> Option<usize> {
        let mut current = scope;
        while let Some(index) = current {
            let scope = &self.scopes[index];
            let hidden = scope.kind == ScopeKind::ClassBody && inside_function;
            let known = scope.names.get(name).filter(|_| !hidden);
            let known = known.and_then(|known| {
                let here = known.iter().filter(|known| known.from <= at);
                let fitting = here.filter(|known| known.space.fits(space));
                fitting.max_by_key(|known| known.from)
            });
            if let Some(known) = known {
                return Some(known.binding);
            }
            inside_function |= scope.kind == ScopeKind::Function;
            current = scope.parent;
        }
        None
    }
}
