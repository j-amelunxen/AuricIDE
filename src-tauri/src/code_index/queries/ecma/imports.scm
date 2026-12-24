; How a file takes names from other files and which names it gives out. Shared
; by JavaScript, JSX, TypeScript and TSX.
;
; Every match is one link between this file and another one, or one export.
; The captures:
;   @import.source
;       the text that says where a name comes from, without its quotes
;   @import.name, @import.local
;       what the other file calls the name and what this file calls it. A
;       match with only one of the two uses the same name on both sides.
;   @import.prefix
;       the start of a source that the imports behind it share, inside the
;       node around it: `crate::shapes` in `use crate::shapes::{Circle, Square}`.
;       It is put in front of what those imports name as their source.
;   @import.all
;       the source of an import that takes in every name of the other file
;       without naming one: `super` in `use super::*`. A name the file uses
;       and does not declare may then come from there. Passing the names on
;       to other files is a match of its own.
;   @reexport.name, @export.name
;       a name of the other file that this file passes on, and the name it
;       passes it on under. Without @export.name the name stays the same.
;   @export.local
;       a name of this file that is exported, under @export.name if there is one
;   @export.declaration
;       a declaration statement. The names it declares at the top of the file
;       are exported under their own names.
;   @export.default
;       the `default` keyword of a default export. It stands in for the
;       declaration when the exported value has no name.
;
; Two settings say what no node spells out:
;   (#set! name "default")  the link takes the other file's default export
;   (#set! name "*")        the link takes the other file as a whole
;   (#set! as "default")    the export is this file's default export
;   (#set! as "*")          every name of the other file is passed on
;   (#set! join "::")       what stands between an @import.prefix and the rest
;   (#set! part "last")     the local name is what follows the last `/` of
;                           the captured node

; --- Imports

; import Square from './Square'
((import_statement
  (import_clause (identifier) @import.local)
  source: (string (string_fragment) @import.source))
  (#set! name "default"))

; import * as shapes from './shapes'
((import_statement
  (import_clause (namespace_import (identifier) @import.local))
  source: (string (string_fragment) @import.source))
  (#set! name "*"))

; import { sum } from './sum'
(import_statement
  (import_clause (named_imports (import_specifier
    name: _ @import.name
    !alias)))
  source: (string (string_fragment) @import.source))

; import { sum as add } from './sum'
(import_statement
  (import_clause (named_imports (import_specifier
    name: _ @import.name
    alias: (identifier) @import.local)))
  source: (string (string_fragment) @import.source))

; --- Imports made while the program runs
;
; `import('./panel')` gives the other file as a whole, once it is loaded. The
; forms below are the ones that say in the text which names are taken.

; const { openPanel } = await import('./panel')
(variable_declarator
  name: (object_pattern (shorthand_property_identifier_pattern) @import.name)
  value: (await_expression (call_expression
    function: (import)
    arguments: (arguments . (string (string_fragment) @import.source) .))))

; const { openPanel: open } = await import('./panel')
(variable_declarator
  name: (object_pattern (pair_pattern
    key: (property_identifier) @import.name
    value: (identifier) @import.local))
  value: (await_expression (call_expression
    function: (import)
    arguments: (arguments . (string (string_fragment) @import.source) .))))

; const panel = await import('./panel')
((variable_declarator
  name: (identifier) @import.local
  value: (await_expression (call_expression
    function: (import)
    arguments: (arguments . (string (string_fragment) @import.source) .))))
  (#set! name "*"))

; import('./panel').then(panel => …). A parameter in brackets is written
; differently in each grammar and stands in the language's own file.
((call_expression
  function: (member_expression
    object: (call_expression
      function: (import)
      arguments: (arguments . (string (string_fragment) @import.source) .))
    property: (property_identifier) @_then)
  arguments: (arguments . (arrow_function parameter: (identifier) @import.local)))
  (#eq? @_then "then")
  (#set! name "*"))

; const Panel = lazy(() => import('./Panel')): a wrapper that makes a
; component of a file takes the file's default export.
((variable_declarator
  name: (identifier) @import.local
  value: (call_expression
    function: [
      (identifier) @_wrapper
      (member_expression property: (property_identifier) @_wrapper)
    ]
    arguments: (arguments . (arrow_function
      body: (call_expression
        function: (import)
        arguments: (arguments . (string (string_fragment) @import.source) .))))))
  (#any-of? @_wrapper "lazy" "dynamic" "loadable")
  (#set! name "default"))

; --- Names passed on from another file

; export { sum } from './sum'
(export_statement
  (export_clause (export_specifier
    name: _ @reexport.name
    !alias))
  source: (string (string_fragment) @import.source))

; export { sum as add } from './sum'
(export_statement
  (export_clause (export_specifier
    name: _ @reexport.name
    alias: _ @export.name))
  source: (string (string_fragment) @import.source))

; export * from './sum'
((export_statement
  "*"
  source: (string (string_fragment) @import.source))
  (#set! name "*")
  (#set! as "*"))

; export * as math from './sum'
((export_statement
  (namespace_export (identifier) @export.name)
  source: (string (string_fragment) @import.source))
  (#set! name "*"))

; --- Names of this file

; export function sum() {}        export const LIMIT = 100
(export_statement
  "export"
  .
  declaration: (_) @export.declaration)

; export default function sum() {}
((export_statement
  "default"
  declaration: (_) @export.declaration)
  (#set! as "default"))

; export default sum
((export_statement
  "default"
  value: (identifier) @export.local)
  (#set! as "default"))

(export_statement "default" @export.default)

; export { sum }
(export_statement
  !source
  (export_clause (export_specifier
    name: (identifier) @export.local
    !alias)))

; export { sum as add }
(export_statement
  !source
  (export_clause (export_specifier
    name: (identifier) @export.local
    alias: _ @export.name)))

; --- CommonJS

; const tools = require('./tools')
((variable_declarator
  name: (identifier) @import.local
  value: (call_expression
    function: (identifier) @_require
    arguments: (arguments . (string (string_fragment) @import.source) .)))
  (#eq? @_require "require")
  (#set! name "*"))

; const { hammer } = require('./tools')
((variable_declarator
  name: (object_pattern (shorthand_property_identifier_pattern) @import.name)
  value: (call_expression
    function: (identifier) @_require
    arguments: (arguments . (string (string_fragment) @import.source) .)))
  (#eq? @_require "require"))

; const { saw: cutter } = require('./tools')
((variable_declarator
  name: (object_pattern
    (pair_pattern
      key: (property_identifier) @import.name
      value: (identifier) @import.local))
  value: (call_expression
    function: (identifier) @_require
    arguments: (arguments . (string (string_fragment) @import.source) .)))
  (#eq? @_require "require"))

; module.exports = { build }
((assignment_expression
  left: (member_expression
    object: (identifier) @_module
    property: (property_identifier) @_exports)
  right: (object (shorthand_property_identifier) @export.local))
  (#eq? @_module "module")
  (#eq? @_exports "exports"))

; module.exports = { size: limit }
((assignment_expression
  left: (member_expression
    object: (identifier) @_module
    property: (property_identifier) @_exports)
  right: (object
    (pair
      key: (property_identifier) @export.name
      value: (identifier) @export.local)))
  (#eq? @_module "module")
  (#eq? @_exports "exports"))

; exports.other = build
((assignment_expression
  left: (member_expression
    object: (identifier) @_exports
    property: (property_identifier) @export.name)
  right: (identifier) @export.local)
  (#eq? @_exports "exports"))

; module.exports.other = build
((assignment_expression
  left: (member_expression
    object: (member_expression
      object: (identifier) @_module
      property: (property_identifier) @_exports)
    property: (property_identifier) @export.name)
  right: (identifier) @export.local)
  (#eq? @_module "module")
  (#eq? @_exports "exports"))

; exports.level = function () {}: the property declared there is exported.
((assignment_expression
  left: (member_expression object: (identifier) @_exports)) @export.declaration
  (#eq? @_exports "exports"))

((assignment_expression
  left: (member_expression
    object: (member_expression
      object: (identifier) @_module
      property: (property_identifier) @_exports))) @export.declaration
  (#eq? @_module "module")
  (#eq? @_exports "exports"))
