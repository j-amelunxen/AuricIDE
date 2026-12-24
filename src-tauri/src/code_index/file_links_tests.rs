//! What a file takes from other files and what it gives out, read from
//! source text.

use super::{FileSymbols, Member, TopLevel};
use crate::code_index::imports_query::{Export, ExportOrigin};
use crate::code_index::languages::LanguageSpec;

pub(super) fn symbols(extension: &str, source: &str) -> FileSymbols {
    let spec = LanguageSpec::for_path(&format!("example.{extension}")).expect("a known extension");
    FileSymbols::parse(spec, source).expect("the source parses")
}

/// Every import as (source, name in the other file, name in this file).
pub(super) fn imports(extension: &str, source: &str) -> Vec<(String, String, String)> {
    symbols(extension, source)
        .imports()
        .iter()
        .map(|import| {
            (
                import.source.clone(),
                import.name.clone(),
                source[import.local.clone()].to_string(),
            )
        })
        .collect()
}

pub(super) fn import(source: &str, name: &str, local: &str) -> (String, String, String) {
    (source.to_string(), name.to_string(), local.to_string())
}

pub(super) fn passed_on(name: &str, source: &str, original: &str) -> Export {
    Export {
        name: name.to_string(),
        origin: ExportOrigin::Other {
            source: source.to_string(),
            name: original.to_string(),
        },
    }
}

pub(super) fn renamed(name: &str, local: &str) -> Export {
    Export {
        name: name.to_string(),
        origin: ExportOrigin::Local(local.to_string()),
    }
}

/// The top-level declarations as (name, kind, exported).
pub(super) fn top_level(extension: &str, source: &str) -> Vec<(String, String, bool)> {
    symbols(extension, source)
        .top_level()
        .iter()
        .map(
            |TopLevel {
                 range,
                 kind,
                 exported,
             }| { (source[range.clone()].to_string(), kind.clone(), *exported) },
        )
        .collect()
}

pub(super) fn declared(name: &str, kind: &str, exported: bool) -> (String, String, bool) {
    (name.to_string(), kind.to_string(), exported)
}

/// The members as (name, what it is declared as, the object's name).
pub(super) fn members(
    extension: &str,
    source: &str,
) -> Vec<(String, Option<String>, Option<String>)> {
    symbols(extension, source)
        .members()
        .iter()
        .map(
            |Member {
                 range,
                 declared_as,
                 object,
                 ..
             }| {
                (
                    source[range.clone()].to_string(),
                    declared_as.clone(),
                    object.clone().map(|object| source[object].to_string()),
                )
            },
        )
        .collect()
}

pub(super) fn member(
    name: &str,
    declared_as: Option<&str>,
    object: Option<&str>,
) -> (String, Option<String>, Option<String>) {
    (
        name.to_string(),
        declared_as.map(str::to_string),
        object.map(str::to_string),
    )
}

#[test]
fn named_default_and_namespace_imports_are_read() {
    let source = "import Square from './Square';\nimport * as shapes from '@shapes';\n\
                  import { sum, average as mean } from \"../math\";\n";
    assert_eq!(
        imports("ts", source),
        [
            import("./Square", "default", "Square"),
            import("@shapes", "*", "shapes"),
            import("../math", "sum", "sum"),
            import("../math", "average", "mean"),
        ]
    );
}

#[test]
fn a_default_import_next_to_named_ones_is_read() {
    let source = "import Square, { side } from './Square';\n";
    assert_eq!(
        imports("tsx", source),
        [
            import("./Square", "default", "Square"),
            import("./Square", "side", "side"),
        ]
    );
}

#[test]
fn type_imports_are_imports() {
    let source =
        "import type { Circle } from './circle';\nimport { type Tone, Disc } from './circle';\n";
    assert_eq!(
        imports("ts", source),
        [
            import("./circle", "Circle", "Circle"),
            import("./circle", "Tone", "Tone"),
            import("./circle", "Disc", "Disc"),
        ]
    );
}

#[test]
fn javascript_imports_are_read_the_same_way() {
    let source = "import tool, { sum as add } from './tool.js';\n";
    assert_eq!(
        imports("js", source),
        [
            import("./tool.js", "default", "tool"),
            import("./tool.js", "sum", "add"),
        ]
    );
    assert_eq!(imports("jsx", source), imports("js", source));
}

#[test]
fn an_import_with_require_takes_the_whole_file() {
    let source = "import files = require('./files');\n";
    assert_eq!(imports("ts", source), [import("./files", "*", "files")]);
}

#[test]
fn the_local_name_of_an_import_is_its_binding() {
    let source = "import { sum as add } from './sum';\nadd(1);\n";
    let symbols = symbols("ts", source);
    let binding = symbols
        .binding_at(source.rfind("add").unwrap())
        .expect("a name");
    let import = symbols.imports_of(binding).next().expect("an import");
    assert_eq!(import.name, "sum");
    assert!(symbols.is_top_level(binding));
}

#[test]
fn names_passed_on_from_another_file_are_exports() {
    let source =
        "export { sum } from './sum';\nexport { sum as add, default as Total } from './sum';\n\
                  export * from './average';\nexport * as shapes from './shapes';\n\
                  export type { Circle } from './circle';\n";
    let symbols = symbols("ts", source);
    assert_eq!(
        symbols.exports(),
        [
            passed_on("sum", "./sum", "sum"),
            passed_on("add", "./sum", "sum"),
            passed_on("Total", "./sum", "default"),
            passed_on("*", "./average", "*"),
            passed_on("shapes", "./shapes", "*"),
            passed_on("Circle", "./circle", "Circle"),
        ]
    );
    assert!(symbols.imports().is_empty());
    assert!(symbols.top_level().is_empty());
}

#[test]
fn exported_declarations_are_marked() {
    let source = "const START = 0;\nexport function sum() {}\nexport const LIMIT = 1, STEP = 2;\n\
                  export class Disc {}\nexport interface Circle {}\nexport type Outline = {};\n\
                  export enum Tone {}\nexport declare const ambient: number;\n\
                  export abstract class Shape {}\n";
    assert_eq!(
        top_level("ts", source),
        [
            declared("START", "variable", false),
            declared("sum", "function", true),
            declared("LIMIT", "variable", true),
            declared("STEP", "variable", true),
            declared("Disc", "class", true),
            declared("Circle", "interface", true),
            declared("Outline", "type", true),
            declared("Tone", "enum", true),
            declared("ambient", "variable", true),
            declared("Shape", "class", true),
        ]
    );
}

#[test]
fn only_names_at_the_top_of_the_file_are_top_level() {
    let source =
        "export function sum(values: number[]) {\n  const total = 0;\n  return total;\n}\n";
    assert_eq!(top_level("ts", source), [declared("sum", "function", true)]);
}

#[test]
fn an_import_is_a_top_level_declaration_that_is_not_exported() {
    let source = "import { sum } from './sum';\n";
    assert_eq!(top_level("ts", source), [declared("sum", "import", false)]);
}

#[test]
fn a_named_default_export_is_exported_as_default_only() {
    for source in [
        "export default function Square() {}\n",
        "export default class Square {}\n",
    ] {
        let symbols = symbols("tsx", source);
        assert_eq!(
            symbols.exports(),
            [renamed("default", "Square")],
            "{source}"
        );
        assert_eq!(symbols.exported_names(source, "Square"), ["default"]);
        assert!(!symbols.top_level()[0].exported);
    }
}

#[test]
fn a_default_export_of_a_name_points_at_that_name() {
    let source = "function Square() {}\nexport default Square;\n";
    let symbols = symbols("ts", source);
    assert_eq!(symbols.exports(), [renamed("default", "Square")]);
    assert_eq!(
        top_level("ts", source),
        [declared("Square", "function", false)]
    );
}

#[test]
fn a_default_export_without_a_name_is_declared_at_its_keyword() {
    for source in [
        "export default function () {}\n",
        "export default class {}\n",
        "export default { side: 1 };\n",
        "const side = 1;\nexport default wrap(side);\n",
    ] {
        let found = top_level("ts", source);
        assert_eq!(
            found.last(),
            Some(&declared("default", "default", true)),
            "{source}"
        );
    }
}

#[test]
fn a_local_export_list_renames_names_of_the_file() {
    let source = "const sum = 1;\nconst hidden = 2;\nexport { sum, sum as add };\n";
    let symbols = symbols("ts", source);
    assert_eq!(
        symbols.exports(),
        [renamed("sum", "sum"), renamed("add", "sum")]
    );
    assert_eq!(symbols.exported_names(source, "sum"), ["sum", "add"]);
    assert!(symbols.exported_names(source, "hidden").is_empty());
}

#[test]
fn methods_fields_and_signatures_are_declared_members() {
    let source =
        "class Client {\n  status = 'idle';\n  constructor() {}\n  send(message: string) {}\n}\n\
                  interface Circle {\n  radius: number;\n  area(): number;\n}\n\
                  type Outline = { width: number };\n\
                  enum Tone {\n  Light,\n  Dark = 'dark',\n}\n\
                  abstract class Shape {\n  abstract area(): number;\n}\n";
    let declared: Vec<_> = members("ts", source)
        .into_iter()
        .map(|(name, declared_as, _)| (name, declared_as.expect("a declaration")))
        .collect();
    let expected = [
        ("status", "field"),
        ("send", "method"),
        ("radius", "property"),
        ("area", "method"),
        ("width", "property"),
        ("Light", "enum_member"),
        ("Dark", "enum_member"),
        ("area", "method"),
    ];
    let expected: Vec<_> = expected
        .iter()
        .map(|(name, kind)| (name.to_string(), kind.to_string()))
        .collect();
    assert_eq!(declared, expected);
}

#[test]
fn javascript_class_members_are_declared_members() {
    let source = "class Client {\n  status = 'idle';\n  send(message) {}\n}\n";
    assert_eq!(
        members("js", source),
        [
            member("status", Some("field"), None),
            member("send", Some("method"), None)
        ]
    );
}

#[test]
fn a_member_that_is_used_knows_the_name_in_front_of_it() {
    let source = "client.send(1);\nthis.status = 2;\nshapes.Tone.Dark;\nlet tone: shapes.Tone;\n";
    assert_eq!(
        members("ts", source),
        [
            member("send", None, Some("client")),
            member("status", None, None),
            member("Tone", None, Some("shapes")),
            member("Dark", None, None),
            member("Tone", None, Some("shapes")),
        ]
    );
}

#[test]
fn a_property_of_a_tag_is_a_member() {
    let source = "const view = <Square side={1} />;\n";
    assert_eq!(members("tsx", source), [member("side", None, None)]);
    assert_eq!(members("jsx", source), [member("side", None, None)]);
}

#[test]
fn a_member_is_found_at_its_offset_and_is_not_a_variable() {
    let source = "const send = 1;\nclient.send(send);\n";
    let symbols = symbols("ts", source);
    let at = source.find(".send").unwrap() + 1;
    assert!(symbols.member_at(at).is_some());
    assert!(symbols.member_at(at + 4).is_some());
    assert!(symbols.member_at(source.find("client").unwrap()).is_none());
    let variable = symbols.binding_at("const ".len()).expect("a name");
    assert_eq!(variable.references.len(), 1);
}

#[test]
fn used_names_are_what_another_file_could_have_declared() {
    let source = "import { sum } from './sum';\nconst START = 0;\n\
                  export function total(values: number[]) {\n  const local = sum(values);\n  \
                  return client.send(local + START + LIMIT);\n}\n";
    let symbols = symbols("ts", source);
    let used: Vec<&str> = symbols.used_names(source).into_iter().collect();
    assert_eq!(used, ["LIMIT", "START", "client", "send", "sum"]);
}

// --- CommonJS

const COMMONJS: &str = "const tools = require('./tools');\n\
                        const { hammer, saw: cutter } = require('./tools');\n\
                        const other = load('./tools');\n\
                        module.exports = { build, size: limit };\n\
                        exports.name = 'kit';\nmodule.exports.run = function () {};\n\
                        exports.other = build;\nfunction build() {}\nconst limit = 1;\n";

#[test]
fn a_require_is_an_import() {
    assert_eq!(
        imports("js", COMMONJS),
        [
            import("./tools", "*", "tools"),
            import("./tools", "hammer", "hammer"),
            import("./tools", "saw", "cutter"),
        ]
    );
}

#[test]
fn what_is_assigned_to_module_exports_is_exported() {
    assert_eq!(
        symbols("js", COMMONJS).exports(),
        [
            renamed("build", "build"),
            renamed("size", "limit"),
            renamed("other", "build"),
        ]
    );
}

#[test]
fn a_value_assigned_to_a_property_of_exports_is_declared_there() {
    let exported: Vec<_> = top_level("js", COMMONJS)
        .into_iter()
        .filter(|(_, _, exported)| *exported)
        .collect();
    assert_eq!(
        exported,
        [
            declared("name", "property", true),
            declared("run", "property", true),
        ]
    );
}
