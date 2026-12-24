//! Every test names a source, a word in it and which of the word's textual
//! occurrences (counted from 0) must resolve to the same binding.

use super::FileSymbols;
use crate::code_index::languages::LanguageSpec;

fn symbols(extension: &str, source: &str) -> FileSymbols {
    let spec = LanguageSpec::for_path(&format!("example.{extension}")).expect("a known extension");
    FileSymbols::parse(spec, source).expect("the source parses")
}

fn positions(source: &str, word: &str) -> Vec<usize> {
    source.match_indices(word).map(|(at, _)| at).collect()
}

fn nth_of(positions: &[usize], start: usize) -> usize {
    positions
        .iter()
        .position(|at| *at == start)
        .expect("an occurrence starts where the word stands in the text")
}

/// The occurrences of `word` bound together with its `nth` one. Empty when the
/// `nth` one is not a name.
pub(super) fn bound_with(extension: &str, source: &str, word: &str, nth: usize) -> Vec<usize> {
    let at = positions(source, word);
    let symbols = symbols(extension, source);
    let Some(binding) = symbols.binding_at(at[nth]) else {
        return Vec::new();
    };
    binding
        .occurrences()
        .iter()
        .map(|range| nth_of(&at, range.start))
        .collect()
}

/// Which occurrences of `word` declare the binding its `nth` one belongs to.
pub(super) fn declared_at(extension: &str, source: &str, word: &str, nth: usize) -> Vec<usize> {
    let at = positions(source, word);
    let symbols = symbols(extension, source);
    let binding = symbols.binding_at(at[nth]).expect("a name");
    binding
        .declarations
        .iter()
        .map(|range| nth_of(&at, range.start))
        .collect()
}

pub(super) const NONE: [usize; 0] = [];

#[test]
fn a_parameter_shadows_an_outer_variable() {
    let source = "const total = 1;\nfunction add(total: number) {\n  return total + 1;\n}\n\
                  console.log(total);\n";
    assert_eq!(bound_with("ts", source, "total", 0), [0, 3]);
    assert_eq!(bound_with("ts", source, "total", 2), [1, 2]);
    assert_eq!(declared_at("ts", source, "total", 3), [0]);
    assert_eq!(declared_at("ts", source, "total", 2), [1]);
}

#[test]
fn an_inner_declaration_shadows_an_outer_one() {
    let source = "const size = 1;\n{\n  const size = 2;\n  use(size);\n}\nuse(size);\n";
    assert_eq!(bound_with("ts", source, "size", 0), [0, 3]);
    assert_eq!(bound_with("ts", source, "size", 1), [1, 2]);
}

#[test]
fn each_function_has_its_own_locals() {
    let source = "function one() { let count = 1; return count; }\n\
                  function two() { let count = 2; return count; }\n";
    assert_eq!(bound_with("ts", source, "count", 0), [0, 1]);
    assert_eq!(bound_with("ts", source, "count", 2), [2, 3]);
}

#[test]
fn arrow_function_parameters_belong_to_the_arrow() {
    let source = "const one = (item) => item;\nconst two = item => item * 2;\n\
                  const three = async ({ item }) => { return item; };\n";
    assert_eq!(bound_with("ts", source, "item", 0), [0, 1]);
    assert_eq!(bound_with("ts", source, "item", 2), [2, 3]);
    assert_eq!(declared_at("ts", source, "item", 3), [2]);
    assert_eq!(bound_with("ts", source, "item", 4), [4, 5]);
}

#[test]
fn a_class_scope_holds_its_type_parameters() {
    let source = "class Box<Item> { value: Item; copy() { return new Box<Item>(); } }\n\
                  class Other<Item> { other: Item; }\nnew Box<number>();\n";
    assert_eq!(bound_with("ts", source, "Item", 0), [0, 1, 2]);
    assert_eq!(bound_with("ts", source, "Item", 3), [3, 4]);
}

#[test]
fn a_class_name_is_known_inside_and_outside_the_class() {
    let source = "class Box<Item> { value: Item; copy() { return new Box<Item>(); } }\n\
                  new Box<number>();\n";
    assert_eq!(bound_with("ts", source, "Box", 1), [0, 1, 2]);
    assert_eq!(declared_at("ts", source, "Box", 1), [0]);
}

#[test]
fn the_module_scope_reaches_into_nested_functions() {
    let source = "const limit = 3;\nfunction outer() {\n  \
                  return () => { if (limit) { return limit; } };\n}\n";
    assert_eq!(bound_with("ts", source, "limit", 2), [0, 1, 2]);
}

#[test]
fn var_is_hoisted_to_the_function_scope() {
    let source = "var flag = 0;\nfunction run(cond) {\n  if (cond) { var flag = 1; }\n  \
                  for (var step = 0; step < 2; step++) {}\n  return flag + step;\n}\nuse(flag);\n";
    assert_eq!(bound_with("ts", source, "flag", 2), [1, 2]);
    assert_eq!(bound_with("ts", source, "flag", 0), [0, 3]);
    assert_eq!(bound_with("ts", source, "step", 3), [0, 1, 2, 3]);
}

#[test]
fn a_var_with_the_name_of_a_parameter_is_the_parameter() {
    let source = "function run(value) { var value = value || 1; return value; }\n";
    assert_eq!(bound_with("js", source, "value", 0), [0, 1, 2, 3]);
    assert_eq!(declared_at("js", source, "value", 0), [0, 1]);
}

#[test]
fn let_and_const_stay_in_their_block() {
    let source = "let item = 0;\nfor (const item of list) { use(item); }\n\
                  for (let item = 0; item < 2; item++) {}\nif (item) { let item = 1; }\n";
    assert_eq!(bound_with("ts", source, "item", 0), [0, 6]);
    assert_eq!(bound_with("ts", source, "item", 1), [1, 2]);
    assert_eq!(bound_with("ts", source, "item", 3), [3, 4, 5]);
    assert_eq!(bound_with("ts", source, "item", 7), [7]);
}

#[test]
fn a_switch_body_is_a_block() {
    let source = "const picked = 0;\nswitch (kind) { case 1: { break; } default: let picked = 2; \
                  use(picked); }\n";
    assert_eq!(bound_with("ts", source, "picked", 0), [0]);
    assert_eq!(bound_with("ts", source, "picked", 1), [1, 2]);
}

#[test]
fn a_function_can_be_used_before_its_declaration() {
    let source = "start();\nfunction start() {}\nfunction host() {\n  inner();\n  \
                  function inner() {}\n}\ninner();\n";
    assert_eq!(bound_with("ts", source, "start", 0), [0, 1]);
    assert_eq!(declared_at("ts", source, "start", 0), [1]);
    assert_eq!(bound_with("ts", source, "inner", 0), [0, 1]);
    assert_eq!(bound_with("ts", source, "inner", 2), [2]);
    assert_eq!(declared_at("ts", source, "inner", 2), NONE);
}

#[test]
fn a_named_function_expression_is_known_only_inside_itself() {
    let source = "const run = function again() { again(); };\nagain();\n";
    assert_eq!(bound_with("ts", source, "again", 0), [0, 1]);
    assert_eq!(bound_with("ts", source, "again", 2), [2]);
}

#[test]
fn overloads_are_one_binding_with_several_declarations() {
    let source = "function parse(input: string): void;\nfunction parse(input: number): void;\n\
                  function parse(input: unknown) {}\nparse(1);\n";
    assert_eq!(bound_with("ts", source, "parse", 3), [0, 1, 2, 3]);
    assert_eq!(declared_at("ts", source, "parse", 3), [0, 1, 2]);
    assert_eq!(bound_with("ts", source, "input", 1), [1]);
}

#[test]
fn an_object_pattern_declares_the_names_it_binds() {
    let source = "const { alpha, beta: gamma, delta = 1, ...others } = source;\n\
                  use(alpha, beta, gamma, delta, others);\n";
    for word in ["alpha", "gamma", "delta", "others"] {
        assert_eq!(bound_with("ts", source, word, 1), [0, 1], "{word}");
        assert_eq!(declared_at("ts", source, word, 1), [0], "{word}");
    }
    assert_eq!(bound_with("ts", source, "beta", 0), NONE);
    assert_eq!(declared_at("ts", source, "beta", 1), NONE);
}

#[test]
fn array_and_nested_patterns_declare_names() {
    let source = "const [first, , [second], ...tail] = list;\nconst { outer: { inner } } = tree;\n\
                  use(first, second, tail, inner, outer);\n";
    for word in ["first", "second", "tail", "inner"] {
        assert_eq!(declared_at("ts", source, word, 1), [0], "{word}");
    }
    assert_eq!(bound_with("ts", source, "outer", 0), NONE);
}

#[test]
fn destructured_parameters_are_parameters() {
    let source = "const width = 0;\nfunction draw({ width, style: [colour] }: Shape, \
                  [depth] = [1]) {\n  return width + colour + depth;\n}\n";
    assert_eq!(bound_with("ts", source, "width", 2), [1, 2]);
    assert_eq!(declared_at("ts", source, "colour", 1), [0]);
    assert_eq!(declared_at("ts", source, "depth", 1), [0]);
    assert_eq!(
        bound_with("js", &source.replace(": Shape", ""), "width", 2),
        [1, 2]
    );
}

#[test]
fn a_destructuring_assignment_declares_nothing() {
    let source = "let left = 1, right = 2;\n[left, right] = [right, left];\n({ left } = box);\n";
    assert_eq!(bound_with("ts", source, "left", 3), [0, 1, 2, 3]);
    assert_eq!(declared_at("ts", source, "left", 3), [0]);
}

#[test]
fn a_default_value_in_a_pattern_is_a_reference() {
    let source = "const fallback = 1;\nfunction pick({ chosen = fallback }) { return chosen; }\n";
    assert_eq!(declared_at("ts", source, "fallback", 1), [0]);
    assert_eq!(bound_with("ts", source, "chosen", 0), [0, 1]);
}

#[test]
fn imports_are_declarations() {
    let source = "import main, { helper, original as renamed } from './lib';\n\
                  import * as kit from './toolbox';\nimport type { Shape } from './geometry';\n\
                  const original = 1;\nuse(main, helper, renamed, kit, original);\n\
                  let shape: Shape;\n";
    for word in ["main", "helper", "renamed", "kit", "Shape"] {
        assert_eq!(bound_with("ts", source, word, 1), [0, 1], "{word}");
        assert_eq!(declared_at("ts", source, word, 1), [0], "{word}");
    }
    // `original` in the import is the name the other file exports, not a local.
    assert_eq!(bound_with("ts", source, "original", 0), NONE);
    assert_eq!(bound_with("ts", source, "original", 1), [1, 2]);
}

#[test]
fn an_import_with_require_is_a_declaration() {
    let source = "import legacy = require('./old');\nlegacy.run();\n";
    assert_eq!(declared_at("ts", source, "legacy", 1), [0]);
}

#[test]
fn types_interfaces_enums_and_classes_are_declarations() {
    let source = "interface User { id: Id }\ntype Id = string;\nenum Colour { Red }\n\
                  class Account {}\nfunction load(user: User, id: Id, colour: Colour): Account \
                  { return new Account(); }\n";
    assert_eq!(declared_at("ts", source, "User", 1), [0]);
    assert_eq!(bound_with("ts", source, "Id", 0), [0, 1, 2]);
    assert_eq!(declared_at("ts", source, "Id", 0), [1]);
    assert_eq!(declared_at("ts", source, "Colour", 1), [0]);
    assert_eq!(bound_with("ts", source, "Account", 0), [0, 1, 2]);
    assert_eq!(declared_at("ts", source, "Account", 2), [0]);
}

#[test]
fn type_parameters_belong_to_their_function_or_type() {
    let source = "function wrap<Value>(input: Value): Value[] { return [input]; }\n\
                  type Value = string;\ninterface Holder<Value> { held: Value }\n\
                  type Maybe<Value> = Value | null;\n";
    assert_eq!(bound_with("ts", source, "Value", 0), [0, 1, 2]);
    assert_eq!(bound_with("ts", source, "Value", 3), [3]);
    assert_eq!(bound_with("ts", source, "Value", 4), [4, 5]);
    assert_eq!(bound_with("ts", source, "Value", 6), [6, 7]);
}

#[test]
fn mapped_and_inferred_type_names_are_declarations() {
    let source =
        "type Mapped<Source, Key extends keyof Source> = { [Name in Key]: Source[Name] };\n\
                  type Element<List> = List extends (infer Member)[] ? Member : never;\n";
    assert_eq!(declared_at("ts", source, "Name", 1), [0]);
    assert_eq!(bound_with("ts", source, "Source", 0), [0, 1, 2]);
    assert_eq!(declared_at("ts", source, "Member", 1), [0]);
}

#[test]
fn names_in_a_function_type_or_tuple_are_not_the_outer_variable() {
    let source = "const total = 1, rest = 2;\n\
                  type Handler = ((total: number) => void) | ((total: string) => void);\n\
                  type Pair = [total: string, rest?: number];\n";
    assert_eq!(bound_with("ts", source, "total", 0), [0]);
    assert_eq!(bound_with("ts", source, "total", 1), [1]);
    assert_eq!(bound_with("ts", source, "total", 2), [2]);
    assert_eq!(bound_with("ts", source, "total", 3), NONE);
    assert_eq!(bound_with("ts", source, "rest", 0), [0]);
    assert_eq!(bound_with("ts", source, "rest", 1), NONE);
}

#[test]
fn a_namespace_keeps_its_var_and_exports_a_name() {
    let source = "namespace Shapes { export const unit = 1; var hidden = unit; }\n\
                  Shapes.unit;\nhidden;\n";
    assert_eq!(declared_at("ts", source, "Shapes", 1), [0]);
    assert_eq!(bound_with("ts", source, "unit", 0), [0, 1]);
    assert_eq!(bound_with("ts", source, "hidden", 0), [0]);
    assert_eq!(bound_with("ts", source, "hidden", 1), [1]);
}

#[test]
fn a_type_reached_through_a_namespace_is_a_member() {
    let source =
        "import * as remote from './service';\nconst Shape = 1;\nlet value: remote.Shape;\n";
    assert_eq!(bound_with("ts", source, "remote", 0), [0, 1]);
    assert_eq!(bound_with("ts", source, "Shape", 0), [0]);
    assert_eq!(bound_with("ts", source, "Shape", 1), NONE);
}

#[test]
fn typeof_in_a_type_refers_to_the_variable() {
    let source = "const settings = {};\ntype Settings = typeof settings;\n";
    assert_eq!(declared_at("ts", source, "settings", 1), [0]);
}

#[test]
fn a_property_name_is_not_an_occurrence_of_a_variable() {
    let source = "const total = 1;\nconst box = { total: 2, sum: total };\nbox.total = total;\n\
                  const short = { total };\n\
                  class Cart { total = 0; read() { return this.total; } }\n";
    assert_eq!(bound_with("ts", source, "total", 0), [0, 2, 4, 5]);
    for member in [1, 3, 6, 7] {
        assert_eq!(
            bound_with("ts", source, "total", member),
            NONE,
            "occurrence {member}"
        );
    }
    assert_eq!(bound_with("js", source, "total", 0), [0, 2, 4, 5]);
}

#[test]
fn a_method_name_is_not_a_variable() {
    let source = "const render = 1;\nclass View { render() { return render; } }\n\
                  const api = { render() {} };\n";
    assert_eq!(bound_with("ts", source, "render", 0), [0, 2]);
}

#[test]
fn a_jsx_tag_is_an_occurrence_of_the_component() {
    let source = "import { AuricIcon } from './icons';\nconst small = <AuricIcon name=\"a\" />;\n\
                  const big = <AuricIcon>label</AuricIcon>;\n";
    for extension in ["tsx", "jsx", "js"] {
        assert_eq!(
            bound_with(extension, source, "AuricIcon", 2),
            [0, 1, 2, 3],
            "{extension}"
        );
        assert_eq!(
            declared_at(extension, source, "AuricIcon", 2),
            [0],
            "{extension}"
        );
    }
}

#[test]
fn a_jsx_member_tag_refers_to_its_object() {
    let source = "import { Menu } from './widgets';\nconst entry = <Menu.Item />;\n";
    assert_eq!(bound_with("tsx", source, "Menu", 1), [0, 1]);
    assert_eq!(bound_with("tsx", source, "Item", 0), NONE);
}

#[test]
fn html_tags_attributes_and_jsx_text_are_not_variables() {
    let source = "const div = 1, title = 2, total = 3;\n\
                  const view = <div title=\"x\">total {title} {total}</div>;\n";
    let void_tag = "const input = 1;\nconst field = <input />;\n";
    for extension in ["tsx", "jsx"] {
        assert_eq!(
            bound_with(extension, void_tag, "input", 0),
            [0],
            "{extension}"
        );
        assert_eq!(bound_with(extension, source, "div", 0), [0], "{extension}");
        assert_eq!(bound_with(extension, source, "div", 1), NONE, "{extension}");
        assert_eq!(
            bound_with(extension, source, "title", 0),
            [0, 2],
            "{extension}"
        );
        assert_eq!(
            bound_with(extension, source, "total", 0),
            [0, 2],
            "{extension}"
        );
    }
}

#[test]
fn text_in_comments_and_strings_never_matches() {
    let source = "const total = 1; // total\n/* total */\n\
                  const text = 'total' + \"total\" + `total ${total}`;\n";
    assert_eq!(bound_with("ts", source, "total", 0), [0, 6]);
    for inert in 1..=5 {
        assert_eq!(
            bound_with("ts", source, "total", inert),
            NONE,
            "occurrence {inert}"
        );
    }
    assert_eq!(bound_with("js", source, "total", 0), [0, 6]);
}

#[test]
fn a_catch_parameter_lives_in_its_clause() {
    let source = "const problem = 0;\ntry { run(); } catch (problem) { report(problem); }\n\
                  use(problem);\n";
    assert_eq!(bound_with("ts", source, "problem", 0), [0, 3]);
    assert_eq!(bound_with("ts", source, "problem", 1), [1, 2]);
}

#[test]
fn an_export_refers_to_the_local_and_its_alias_is_no_name() {
    let source = "const total = 1;\nexport { total as sum };\nconst sum = 2;\n\
                  export { other } from './elsewhere';\nconst other = 3;\n";
    assert_eq!(bound_with("ts", source, "total", 0), [0, 1]);
    assert_eq!(bound_with("ts", source, "sum", 0), NONE);
    assert_eq!(bound_with("ts", source, "sum", 1), [1]);
    assert_eq!(bound_with("ts", source, "other", 0), NONE);
    assert_eq!(bound_with("ts", source, "other", 1), [1]);
}

#[test]
fn a_name_declared_elsewhere_is_one_binding_without_a_declaration() {
    let source = "console.log(1);\nfunction quiet() { console.log(2); }\n";
    assert_eq!(bound_with("ts", source, "console", 0), [0, 1]);
    assert_eq!(declared_at("ts", source, "console", 0), NONE);
}

#[test]
fn javascript_parameters_are_declarations() {
    let source = "const size = 1;\nfunction area(size, scale = size, ...rest) \
                  { return size * scale + rest.length; }\nuse(size);\n";
    assert_eq!(bound_with("js", source, "size", 0), [0, 4]);
    assert_eq!(bound_with("js", source, "size", 1), [1, 2, 3]);
    assert_eq!(declared_at("js", source, "scale", 1), [0]);
    assert_eq!(declared_at("js", source, "rest", 1), [0]);
    assert_eq!(bound_with("mjs", source, "size", 1), [1, 2, 3]);
    assert_eq!(bound_with("cjs", source, "size", 1), [1, 2, 3]);
}

#[test]
fn a_javascript_class_is_a_declaration() {
    let source = "class Shape { grow() { return new Shape(); } }\nconst one = new Shape();\n";
    assert_eq!(bound_with("js", source, "Shape", 2), [0, 1, 2]);
    assert_eq!(declared_at("js", source, "Shape", 2), [0]);
}

#[test]
fn var_in_a_for_of_loop_is_hoisted() {
    let source = "function walk(list) {\n  for (var entry of list) {}\n  return entry;\n}\n";
    assert_eq!(declared_at("js", source, "entry", 1), [0]);
    assert_eq!(declared_at("ts", source, "entry", 1), [0]);
}

#[test]
fn generators_declare_like_functions() {
    let source = "function* numbers(limit) { yield limit; }\n\
                  const again = function* inner() { inner; };\nnumbers(1);\ninner;\n\
                  const limit = 0;\n";
    assert_eq!(declared_at("ts", source, "numbers", 1), [0]);
    assert_eq!(bound_with("ts", source, "limit", 0), [0, 1]);
    assert_eq!(bound_with("ts", source, "limit", 2), [2]);
    assert_eq!(bound_with("ts", source, "inner", 0), [0, 1]);
    assert_eq!(bound_with("ts", source, "inner", 2), [2]);
}

#[test]
fn a_class_expression_is_known_only_inside_itself() {
    let source = "const Made = class Inner { copy() { return new Inner(); } };\nnew Inner();\n";
    for extension in ["ts", "js"] {
        assert_eq!(
            bound_with(extension, source, "Inner", 0),
            [0, 1],
            "{extension}"
        );
        assert_eq!(
            bound_with(extension, source, "Inner", 2),
            [2],
            "{extension}"
        );
    }
}

#[test]
fn an_abstract_class_is_a_declaration() {
    let source = "abstract class Shape<Unit> { abstract area(scale: Unit): Unit; }\n\
                  let shape: Shape<number>;\ntype Unit = number;\n";
    assert_eq!(declared_at("ts", source, "Shape", 1), [0]);
    assert_eq!(bound_with("ts", source, "Unit", 0), [0, 1, 2]);
    assert_eq!(bound_with("ts", source, "Unit", 3), [3]);
}

#[test]
fn the_key_of_an_index_signature_is_not_the_outer_variable() {
    let source = "const key = 1;\n\
                  interface Table { [key: string]: number; [key: number]: number }\n";
    assert_eq!(bound_with("ts", source, "key", 0), [0]);
    assert_eq!(bound_with("ts", source, "key", 1), [1]);
    assert_eq!(bound_with("ts", source, "key", 2), [2]);
}

#[test]
fn a_re_exported_namespace_is_no_local_name() {
    let source = "const all = 1;\nexport * as all from './elsewhere';\n";
    assert_eq!(bound_with("ts", source, "all", 0), [0]);
    assert_eq!(bound_with("ts", source, "all", 1), NONE);
}

#[test]
fn a_tag_with_a_namespace_is_not_a_variable() {
    let source = "const svg = 1, rect = 2;\nconst view = <svg:rect />;\n";
    for extension in ["tsx", "jsx"] {
        assert_eq!(bound_with(extension, source, "svg", 0), [0], "{extension}");
        assert_eq!(bound_with(extension, source, "rect", 0), [0], "{extension}");
    }
}

#[test]
fn a_using_declaration_is_a_variable() {
    let source = "{\n  using handle = open();\n  handle.read();\n}\n";
    assert_eq!(declared_at("js", source, "handle", 1), [0]);
}

#[test]
fn methods_have_their_own_parameters() {
    let source = "const size = 1;\nclass Box { grow(size) { return size; } }\n\
                  const api = { shrink(size) { return size; } };\n";
    for extension in ["ts", "js"] {
        assert_eq!(bound_with(extension, source, "size", 0), [0], "{extension}");
        assert_eq!(
            bound_with(extension, source, "size", 1),
            [1, 2],
            "{extension}"
        );
        assert_eq!(
            bound_with(extension, source, "size", 3),
            [3, 4],
            "{extension}"
        );
    }
}

#[test]
fn a_static_block_keeps_its_var() {
    let source = "var ready = 0;\nclass Loader { static { var ready = 1; use(ready); } }\n";
    assert_eq!(bound_with("ts", source, "ready", 0), [0]);
    assert_eq!(bound_with("ts", source, "ready", 1), [1, 2]);
}

#[test]
fn an_optional_parameter_is_a_parameter() {
    let source = "const total = 1;\nfunction show(total?: number) { return total; }\n";
    assert_eq!(bound_with("ts", source, "total", 0), [0]);
    assert_eq!(declared_at("ts", source, "total", 2), [1]);
}

#[test]
fn every_signature_has_its_own_parameters() {
    let source = "interface Api {\n  run(total: number): void;\n  stop(total: number): void;\n  \
                  (total: string): void;\n  (total: number): void;\n  \
                  new (total: boolean): Api;\n  new (total: string): Api;\n}\n\
                  type Make = (new (total: number) => Api) | (new (total: string) => Api);\n\
                  abstract class Base {\n  abstract one(total: number): void;\n  \
                  abstract two(total: string): void;\n}\n";
    assert_eq!(positions(source, "total").len(), 10);
    for nth in 0..10 {
        assert_eq!(
            bound_with("ts", source, "total", nth),
            [nth],
            "occurrence {nth}"
        );
    }
}

#[test]
fn a_module_block_declares_its_name_and_keeps_its_var() {
    let source = "module Legacy { var hidden = 1; }\nLegacy;\nhidden;\n";
    assert_eq!(declared_at("ts", source, "Legacy", 1), [0]);
    assert_eq!(bound_with("ts", source, "hidden", 0), [0]);
    assert_eq!(bound_with("ts", source, "hidden", 1), [1]);
}

#[test]
fn an_import_alias_is_a_declaration() {
    let source = "import Short = Outer.Inner;\nlet value: Short;\n";
    assert_eq!(declared_at("ts", source, "Short", 1), [0]);
    assert_eq!(declared_at("ts", source, "Outer", 0), NONE);
}

#[test]
fn keywords_and_blank_space_are_not_names() {
    let source = "function add(total) {\n  return total;\n}\n";
    let symbols = symbols("ts", source);
    assert!(symbols
        .binding_at(source.find("return").unwrap() + 2)
        .is_none());
    assert!(symbols
        .binding_at(source.find("  return").unwrap())
        .is_none());
    assert!(symbols.binding_at(source.len()).is_none());
    assert!(symbols.binding_at(source.len() + 10).is_none());
}

#[test]
fn the_offset_may_be_anywhere_in_the_name_or_right_behind_it() {
    let source = "const total = 1;\nuse( total );\n";
    let symbols = symbols("ts", source);
    let start = source.rfind("total").unwrap();
    for offset in start..=start + "total".len() {
        let binding = symbols.binding_at(offset).expect("on the name");
        assert_eq!(binding.declarations, [6..11], "offset {offset}");
    }
    assert!(symbols.binding_at(start - 1).is_none());
}

#[test]
fn a_syntax_error_does_not_lose_the_names_around_it() {
    let source = "const total = 1;\nconst = ;\nuse(total);\n";
    assert_eq!(bound_with("ts", source, "total", 1), [0, 1]);
}

#[test]
fn the_text_that_was_read_last_is_not_read_again() {
    let spec = LanguageSpec::for_path("example.ts").expect("a known extension");
    let read = |source: &str| FileSymbols::parse_shared(spec, source).expect("the source parses");
    // Other tests read files at the same time and may get in between, so
    // one of a few tries has to find the first reading still kept.
    let kept =
        (0..50).any(|_| std::sync::Arc::ptr_eq(&read("const kept = 1;"), &read("const kept = 1;")));
    assert!(kept);
    let other = read("const other = 1;");
    assert!(other.binding_at(6).is_some());
    assert!(!std::sync::Arc::ptr_eq(&other, &read("const kept = 1;")));
}

#[test]
fn a_document_uses_its_names_and_takes_the_files_it_links_to_as_a_whole() {
    let text = "`StatusIcon`, see [source](src/StatusIcon.tsx) and `StatusIcon()`.\n";
    let document = symbols("md", text);
    assert_eq!(Vec::from_iter(document.used_names(text)), ["StatusIcon"]);
    assert!(document.top_level().is_empty());
    let written = document.undeclared(text, "StatusIcon").unwrap();
    assert_eq!(written.references.len(), 2);
    let links: Vec<(&str, &str)> = document
        .imports()
        .iter()
        .map(|link| (link.source.as_str(), link.name.as_str()))
        .collect();
    assert_eq!(links, [("src/StatusIcon.tsx", "*")]);
}

/// A place is the use of a variable or the use of a member, not both. The
/// navigation relies on it: for a member it looks in other files by the
/// spelling alone. The short form of an object key is the one place that is
/// both, and the next test is about it.
#[test]
fn a_use_of_a_member_is_no_use_of_the_variable_spelled_like_it() {
    let cases = [
        (
            "tsx",
            "const total = 1;\nbox.total;\n<Box total={total} />;\nconst o = { total: total };\n",
        ),
        ("py", "total = 1\nbox.total\n"),
        ("rs", "fn f(total: u8, p: P) { p.total; }\n"),
        (
            "go",
            "package a\nfunc f(total int, p P) P { _ = p.total; return P{total: total} }\n",
        ),
    ];
    for (extension, source) in cases {
        let symbols = symbols(extension, source);
        let used: Vec<_> = symbols
            .members()
            .iter()
            .filter(|member| member.declared_as.is_none())
            .collect();
        assert!(!used.is_empty(), "{extension}: no member in {source:?}");
        for member in used {
            assert!(
                symbols.binding_at(member.range.start).is_none(),
                "{extension}: the member at {} is a variable too",
                member.range.start
            );
        }
    }
}

/// `{ total }` reads the variable `total` and fills the member `total`, and
/// `const { total } = box` reads the member and declares the variable.
#[test]
fn the_short_form_of_a_key_is_the_variable_and_names_the_member() {
    let text = "const total = 1;\nconst box = { total, size: total };\nconst { size, total: sum } = box;\n";
    for extension in ["ts", "tsx", "js", "jsx"] {
        let symbols = symbols(extension, text);
        let members: Vec<&str> = symbols
            .members()
            .iter()
            .map(|member| &text[member.range.clone()])
            .collect();
        assert_eq!(members, ["total", "size", "size", "total"], "{extension}");
        assert!(symbols.members().iter().all(|m| m.declared_as.is_none()));
        // The shorthand in the literal is a use of the variable.
        let variable = symbols.binding_at(6).unwrap();
        assert_eq!(variable.references.len(), 2, "{extension}");
        // The one in the pattern declares a variable of its own, and a key
        // with a value behind it is no variable at all.
        let size = symbols
            .binding_at(text.find("{ size,").unwrap() + 2)
            .unwrap();
        assert_eq!(size.declarations.len(), 1, "{extension}");
        let key = text.find("size: total").unwrap();
        assert!(symbols.binding_at(key).is_none(), "{extension}");
        assert!(symbols
            .binding_at(text.find("total: sum").unwrap())
            .is_none());
    }
}
