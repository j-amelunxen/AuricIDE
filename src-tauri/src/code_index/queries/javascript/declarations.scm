
; --- JavaScript and JSX only

; A parameter is a name or a pattern directly in the parameter list.
(formal_parameters (_) @declaration.parameter)

(using_declaration
  (variable_declarator name: (_) @declaration.variable))

(field_definition
  property: [(property_identifier) (private_property_identifier)] @member.field)
