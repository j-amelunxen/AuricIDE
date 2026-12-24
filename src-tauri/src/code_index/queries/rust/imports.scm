; How a Rust file takes names from other modules and which names it gives
; out. The captures and settings are described at the top of
; `queries/ecma/imports.scm`.

; --- Imports

; use crate::shapes::Circle
(use_declaration
  argument: (scoped_identifier
    path: (_) @import.source
    name: (identifier) @import.name))

; use crate::shapes::Circle as Round
(use_declaration
  argument: (use_as_clause
    path: (scoped_identifier
      path: (_) @import.source
      name: (identifier) @import.name)
    alias: (identifier) @import.local))

; The names in a list. Their source is the path in front of the list, put
; there by the prefix patterns below.
(use_list (identifier) @import.name)

(use_list
  (scoped_identifier
    path: (_) @import.source
    name: (identifier) @import.name))

(use_list
  (use_as_clause
    path: (identifier) @import.name
    alias: (identifier) @import.local))

(use_list
  (use_as_clause
    path: (scoped_identifier
      path: (_) @import.source
      name: (identifier) @import.name)
    alias: (identifier) @import.local))

; use super::tools::{self}: the module `tools` under its own name
((scoped_use_list
  path: [
    (identifier) @import.local
    (scoped_identifier name: (identifier) @import.local)
  ] @import.source
  list: (use_list (self)))
  (#set! name "*"))

; use crate::shapes::{…}
((scoped_use_list path: (_) @import.prefix)
  (#set! join "::"))

; mod checks { use super::helper; }: the path counts from inside `checks`.
((mod_item
  name: (identifier) @import.prefix
  body: (declaration_list))
  (#set! join "/"))

; mod report; is the file of that module under the name `report`.
((mod_item
  name: (identifier) @import.source @import.local
  !body)
  (#set! name "*"))

; use super::*, and `shapes::*` in a list
(use_wildcard (_) @import.all)

; --- Names passed on from another file

; pub use crate::shapes::*
((source_file
  (use_declaration
    (visibility_modifier)
    argument: (use_wildcard (_) @import.source)))
  (#set! name "*"))

; --- Exports
;
; Every item at the top of a file can be reached from other modules of the
; crate, whatever its visibility. An imported name only with `pub`.

(source_file
  [
    (function_item)
    (struct_item)
    (union_item)
    (enum_item)
    (trait_item)
    (type_item)
    (const_item)
    (static_item)
    (mod_item)
    (macro_definition)
  ] @export.declaration)

(source_file (use_declaration (visibility_modifier)) @export.declaration)
