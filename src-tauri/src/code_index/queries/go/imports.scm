; How a Go file takes names from other packages and which names it gives out.
; The captures and settings are described at the top of
; `queries/ecma/imports.scm`.

; --- Imports
;
; A package is imported as a whole and its names are used behind a dot.

; import geo "example.com/kit/shapes"
((import_spec
  name: (package_identifier) @import.local
  path: (interpreted_string_literal (interpreted_string_literal_content) @import.source))
  (#set! name "*"))

; import "example.com/kit/shapes": the name is `shapes`
((import_spec
  !name
  path: (interpreted_string_literal
    (interpreted_string_literal_content) @import.source @import.local))
  (#set! name "*")
  (#set! part "last"))

; --- Exports
;
; A name at the top of a file that starts with a capital letter.

((function_declaration name: (identifier) @export.declaration)
  (#match? @export.declaration "^[A-Z]"))
((type_spec name: (type_identifier) @export.declaration)
  (#match? @export.declaration "^[A-Z]"))
((type_alias name: (type_identifier) @export.declaration)
  (#match? @export.declaration "^[A-Z]"))
((var_spec name: (identifier) @export.declaration)
  (#match? @export.declaration "^[A-Z]"))
((const_spec name: (identifier) @export.declaration)
  (#match? @export.declaration "^[A-Z]"))
