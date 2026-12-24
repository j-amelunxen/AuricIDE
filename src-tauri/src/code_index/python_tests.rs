//! Python read from source text: which occurrences of a word mean the same
//! name, what a file imports and what it declares for others.

use super::link_tests::{
    declared, import, imports, member, members, passed_on, symbols, top_level,
};
use super::tests::{bound_with, declared_at, NONE};

#[test]
fn a_parameter_shadows_a_module_name() {
    let source = "total = 1\ndef add(total):\n    return total + 1\nprint(total)\n";
    assert_eq!(bound_with("py", source, "total", 0), [0, 3]);
    assert_eq!(bound_with("py", source, "total", 1), [1, 2]);
}

#[test]
fn a_name_of_a_class_body_is_not_seen_inside_its_methods() {
    let source = "limit = 1\nclass Box:\n    limit = 2\n    doubled = limit * 2\n    \
                  def read(self):\n        return limit\n";
    assert_eq!(bound_with("py", source, "limit", 1), [1, 2]);
    assert_eq!(bound_with("py", source, "limit", 3), [0, 3]);
}

#[test]
fn a_lambda_and_a_comprehension_have_names_of_their_own() {
    let source = "item = 0\ndouble = lambda item: item * 2\n\
                  squares = [item * item for item in range(3)]\nprint(item)\n";
    assert_eq!(bound_with("py", source, "item", 1), [1, 2]);
    assert_eq!(bound_with("py", source, "item", 5), [3, 4, 5]);
    assert_eq!(bound_with("py", source, "item", 0), [0, 6]);
}

#[test]
fn global_and_nonlocal_take_the_name_from_further_out() {
    let source = "count = 0\ndef bump():\n    global count\n    count = count + 1\n\
                  def outer():\n    seen = 0\n    def inner():\n        nonlocal seen\n        \
                  seen = seen + 1\n    return inner\n\
                  def local():\n    count = 5\n    return count\n";
    assert_eq!(bound_with("py", source, "count", 0), [0, 1, 2, 3]);
    assert_eq!(declared_at("py", source, "count", 2), [0]);
    assert_eq!(bound_with("py", source, "count", 4), [4, 5]);
    assert_eq!(bound_with("py", source, "seen", 0), [0, 1, 2, 3]);
    assert_eq!(declared_at("py", source, "seen", 3), [0]);
}

#[test]
fn every_kind_of_parameter_is_declared() {
    let source = "def call(first, second=1, *rest, flag: bool, size: int = 2, **options):\n    \
                  return first, second, rest, flag, size, options\n";
    for word in ["first", "second", "rest", "flag", "size", "options"] {
        assert_eq!(bound_with("py", source, word, 1), [0, 1], "{word}");
        assert_eq!(declared_at("py", source, word, 1), [0], "{word}");
    }
}

#[test]
fn assignment_targets_declare_names() {
    let source = "def read(pairs, path):\n    left, (middle, right) = pairs\n    \
                  for index, entry in enumerate(pairs):\n        print(index, entry)\n    \
                  with open(path) as handle:\n        handle.read()\n    \
                  try:\n        pass\n    except ValueError as problem:\n        print(problem)\n    \
                  if (size := len(pairs)) > 1:\n        print(size)\n    \
                  return left, middle, right\n";
    let words = [
        "left", "middle", "right", "index", "entry", "handle", "problem", "size",
    ];
    for word in words {
        assert_eq!(bound_with("py", source, word, 1), [0, 1], "{word}");
        assert_eq!(declared_at("py", source, word, 1), [0], "{word}");
    }
}

#[test]
fn a_name_used_above_its_assignment_is_still_the_local() {
    let source = "total = 0\ndef late():\n    print(total)\n    total = 1\n";
    assert_eq!(bound_with("py", source, "total", 1), [1, 2]);
    assert_eq!(declared_at("py", source, "total", 1), [2]);
}

#[test]
fn a_second_assignment_uses_the_name_the_first_declared() {
    let source = "count = 0\ncount = count + 1\n";
    assert_eq!(bound_with("py", source, "count", 2), [0, 1, 2]);
    assert_eq!(declared_at("py", source, "count", 2), [0]);
}

#[test]
fn functions_classes_and_decorators_are_names() {
    let source = "def logged(function):\n    return function\n@logged\ndef work():\n    pass\n\
                  class Tool:\n    pass\nTool()\nwork()\n";
    assert_eq!(bound_with("py", source, "logged", 1), [0, 1]);
    assert_eq!(bound_with("py", source, "work", 1), [0, 1]);
    assert_eq!(bound_with("py", source, "Tool", 1), [0, 1]);
}

#[test]
fn text_in_strings_and_comments_is_no_name() {
    let source = "name = 1\n# name in a comment\ntext = \"name in a string\"\nprint(name)\n";
    assert_eq!(bound_with("py", source, "name", 0), [0, 3]);
    assert_eq!(bound_with("py", source, "name", 1), NONE);
    assert_eq!(bound_with("py", source, "name", 2), NONE);
}

#[test]
fn attributes_methods_and_class_names_are_members() {
    let source = "class Box:\n    size = 1\n    def area(self):\n        \
                  self.total = self.size\n        return box.send(key=1)\n";
    assert_eq!(
        members("py", source),
        [
            member("size", Some("field"), None),
            member("area", Some("method"), None),
            member("total", Some("field"), None),
            member("size", None, Some("self")),
            member("send", None, Some("box")),
        ]
    );
    // The name of a keyword argument belongs to the function that is called.
    assert_eq!(bound_with("py", source, "key", 0), NONE);
}

#[test]
fn a_method_is_also_a_name_of_its_class_body() {
    let source = "class Box:\n    @property\n    def area(self):\n        return 1\n    \
                  @area.setter\n    def area(self, value):\n        pass\n";
    assert_eq!(bound_with("py", source, "area", 1), [0, 1, 2]);
}

#[test]
fn every_form_of_import_is_read() {
    let source = "import os\nimport shapes.circle\nimport shapes.circle as round\n\
                  from shapes.circle import Circle, area as measure\n\
                  from . import settings\nfrom ..kit.tools import hammer\n";
    // A name taken from a module may be a module itself, so it is read both
    // ways: as that module, and as a name in the module it is taken from.
    assert_eq!(
        imports("py", source),
        [
            import("os", "*", "os"),
            import("shapes", "*", "shapes"),
            import("shapes.circle", "*", "round"),
            import("shapes.circle.Circle", "*", "Circle"),
            import("shapes.circle", "Circle", "Circle"),
            import("shapes.circle.area", "*", "measure"),
            import("shapes.circle", "area", "measure"),
            import(".settings", "*", "settings"),
            import(".", "settings", "settings"),
            import("..kit.tools.hammer", "*", "hammer"),
            import("..kit.tools", "hammer", "hammer"),
        ]
    );
    assert_eq!(bound_with("py", source, "round", 0), [0]);
    // The rest of a dotted path names no variable.
    assert_eq!(bound_with("py", source, "kit", 0), NONE);
}

#[test]
fn an_imported_name_is_bound_to_its_uses() {
    let source = "from shapes import Circle as Round\nimport shapes.circle\n\
                  Round(shapes.circle.PI)\n";
    assert_eq!(bound_with("py", source, "Round", 0), [0, 1]);
    assert_eq!(declared_at("py", source, "shapes", 2), [1]);
}

#[test]
fn every_name_at_the_top_of_a_module_can_be_imported() {
    let source = "import os\nLIMIT = 1\ndef run():\n    inner = 2\nclass Tool:\n    size = 3\n";
    assert_eq!(
        top_level("py", source),
        [
            declared("os", "import", true),
            declared("LIMIT", "variable", true),
            declared("run", "function", true),
            declared("Tool", "class", true),
        ]
    );
}

#[test]
fn a_star_import_passes_every_name_on() {
    let source = "from .square import *\n";
    assert_eq!(
        symbols("py", source).exports(),
        [passed_on("*", ".square", "*")]
    );
}

#[test]
fn a_dotted_object_is_kept_as_the_path_of_its_member() {
    let source = "import app.settings\nprint(app.settings.LIMIT)\n";
    let symbols = symbols("py", source);
    let limit = symbols
        .members()
        .iter()
        .find(|member| &source[member.range.clone()] == "LIMIT")
        .expect("a member");
    let path = limit.path.clone().expect("a path in front of the member");
    assert_eq!(&source[path], "app.settings");
}

/// The body of a class starts where its first method starts. Whichever of
/// the two scopes the query reports first, the body is the outer one.
#[test]
fn a_first_method_lies_inside_its_class_body() {
    let source = "class Box:\n    def read(self):\n        return 1\n\n    \
                  def write(self):\n        return self.read()\n";
    // The scopes come out of a map in an order that changes from run to run.
    for _ in 0..40 {
        assert_eq!(
            top_level("py", source),
            [declared("Box", "class", true)],
            "a method is no name of the module"
        );
    }
}
