
; --- TypeScript and TSX only

; import fs = require('./files')
((import_statement
  (import_require_clause
    (identifier) @import.local
    source: (string (string_fragment) @import.source)))
  (#set! name "*"))

; import('./panel').then((panel) => …)
((call_expression
  function: (member_expression
    object: (call_expression
      function: (import)
      arguments: (arguments . (string (string_fragment) @import.source) .))
    property: (property_identifier) @_then)
  arguments: (arguments . (arrow_function
    parameters: (formal_parameters . (required_parameter pattern: (identifier) @import.local) .))))
  (#eq? @_then "then")
  (#set! name "*"))

; import('./panel').then(({ openPanel }) => …)
((call_expression
  function: (member_expression
    object: (call_expression
      function: (import)
      arguments: (arguments . (string (string_fragment) @import.source) .))
    property: (property_identifier) @_then)
  arguments: (arguments . (arrow_function
    parameters: (formal_parameters . (required_parameter pattern: (object_pattern
      (shorthand_property_identifier_pattern) @import.name)) .))))
  (#eq? @_then "then"))

; import('./panel').then(({ openPanel: open }) => …)
((call_expression
  function: (member_expression
    object: (call_expression
      function: (import)
      arguments: (arguments . (string (string_fragment) @import.source) .))
    property: (property_identifier) @_then)
  arguments: (arguments . (arrow_function
    parameters: (formal_parameters . (required_parameter pattern: (object_pattern (pair_pattern
      key: (property_identifier) @import.name
      value: (identifier) @import.local))) .))))
  (#eq? @_then "then"))
