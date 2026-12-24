; --- JavaScript and JSX only

; import('./panel').then((panel) => …)
((call_expression
  function: (member_expression
    object: (call_expression
      function: (import)
      arguments: (arguments . (string (string_fragment) @import.source) .))
    property: (property_identifier) @_then)
  arguments: (arguments . (arrow_function
    parameters: (formal_parameters . (identifier) @import.local .))))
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
    parameters: (formal_parameters . (object_pattern
      (shorthand_property_identifier_pattern) @import.name) .))))
  (#eq? @_then "then"))

; import('./panel').then(({ openPanel: open }) => …)
((call_expression
  function: (member_expression
    object: (call_expression
      function: (import)
      arguments: (arguments . (string (string_fragment) @import.source) .))
    property: (property_identifier) @_then)
  arguments: (arguments . (arrow_function
    parameters: (formal_parameters . (object_pattern (pair_pattern
      key: (property_identifier) @import.name
      value: (identifier) @import.local)) .))))
  (#eq? @_then "then"))
