; How a Python file takes names from other files and which names it gives
; out. The captures and settings are described at the top of
; `queries/ecma/imports.scm`.

; --- Imports

; import shapes.circle: the name `shapes` is the package `shapes`
((import_statement
  name: (dotted_name . (identifier) @import.source @import.local))
  (#set! name "*"))

; import shapes.circle as round
((import_statement
  name: (aliased_import
    name: (dotted_name) @import.source
    alias: (identifier) @import.local))
  (#set! name "*"))

; from shapes.circle import Circle
(import_from_statement
  module_name: (_) @import.source
  name: (dotted_name (identifier) @import.name))

; from shapes.circle import area as measure
(import_from_statement
  module_name: (_) @import.source
  name: (aliased_import
    name: (dotted_name (identifier) @import.name)
    alias: (identifier) @import.local))

; from .square import *
(import_from_statement
  module_name: (_) @import.all
  (wildcard_import))

; --- Names passed on from another file

; from .square import *
((import_from_statement
  module_name: (_) @import.source
  (wildcard_import))
  (#set! name "*"))

; --- Exports
;
; Every name at the top of a module can be imported, an imported one included.

(module (_) @export.declaration)
