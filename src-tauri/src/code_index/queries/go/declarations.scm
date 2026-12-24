; Declarations and scopes of Go. The captures and settings are described at
; the top of `queries/ecma/declarations.scm`.

; --- Scopes
;
; The body of a function shares the scope of its parameters and results.
; `if`, `for` and `switch` keep what their header declares, and each of their
; blocks and cases is a scope inside of that.

[
  (function_declaration)
  (method_declaration)
  (func_literal)
  (function_type)
  (method_elem)
] @scope.function

[
  (if_statement)
  (for_statement)
  (expression_switch_statement)
  (type_switch_statement)
  (select_statement)
  (expression_case)
  (default_case)
  (type_case)
  (communication_case)
  (type_spec)
] @scope.block

(statement_list (block) @scope.block)
(labeled_statement (block) @scope.block)
(if_statement consequence: (block) @scope.block)
(if_statement alternative: (block) @scope.block)
(for_statement body: (block) @scope.block)

; --- Names

(identifier) @reference
(type_identifier) @reference
(package_identifier) @reference

(package_clause (package_identifier) @ignore)
((identifier) @ignore (#eq? @ignore "_"))

; --- Package level

((function_declaration name: (identifier) @declaration.function)
  (#set! scope "parent"))

((type_spec name: (type_identifier) @declaration.type)
  (#set! scope "parent"))
(type_alias name: (type_identifier) @declaration.type)

(source_file (var_declaration (var_spec name: (identifier) @declaration.variable)))
(source_file
  (var_declaration (var_spec_list (var_spec name: (identifier) @declaration.variable))))
(source_file (const_declaration (const_spec name: (identifier) @declaration.constant)))

(type_parameter_declaration name: (identifier) @declaration.type_parameter)

; --- Parameters, results and receivers

(parameter_declaration name: (identifier) @declaration.parameter)
(variadic_parameter_declaration name: (identifier) @declaration.parameter)

; --- Local variables
;
; A local name is known from the end of its statement on. `:=` declares the
; names its scope does not have yet and assigns to the ones it has.

(statement_list
  (var_declaration (var_spec name: (identifier) @declaration.variable)) @visible.after)
(statement_list
  (var_declaration
    (var_spec_list (var_spec name: (identifier) @declaration.variable))) @visible.after)
(statement_list
  (const_declaration (const_spec name: (identifier) @declaration.constant)) @visible.after)

((short_var_declaration
  left: (expression_list (identifier) @declaration.variable)) @visible.after
  (#set! again "use"))

; for index, item := range items
(range_clause
  left: (expression_list (identifier) @declaration.variable)
  ":=") @visible.after

; switch kind := value.(type)
(type_switch_statement alias: (expression_list (identifier) @declaration.variable))

; case message := <-inbox:
(receive_statement
  left: (expression_list (identifier) @declaration.variable)
  ":=") @visible.after

; --- Imports

(import_spec name: (package_identifier) @declaration.import)

; Without a name of its own a package goes by the end of its path.
((import_spec
  !name
  path: (interpreted_string_literal (interpreted_string_literal_content) @declaration.import))
  (#set! part "last"))

; --- Members

(field_declaration name: (field_identifier) @member.field)
(method_declaration name: (field_identifier) @member.method)
(method_elem name: (field_identifier) @member.method)

(selector_expression field: (field_identifier) @member)
(selector_expression
  operand: (identifier) @member.object
  field: (field_identifier) @member)

; shapes.Circle as a type
(qualified_type
  package: (package_identifier) @member.object
  name: (type_identifier) @member)

; Point{width: 1}: the key is a field, unless the literal is a map.
((composite_literal
  type: (_) @_type
  body: (literal_value (keyed_element key: (literal_element (identifier) @member))))
  (#not-match? @_type "^map\\["))

(literal_element
  (literal_value (keyed_element key: (literal_element (identifier) @member))))

; A key in a map literal is an expression. The literal is a map where its
; elements are maps, whether it stands as an element or behind a key …
(composite_literal
  type: [
    (map_type value: (map_type))
    (slice_type element: (map_type))
    (array_type element: (map_type))
  ]
  body: (literal_value [
    (literal_element
      (literal_value (keyed_element key: (literal_element (identifier) @variable))))
    (keyed_element value: (literal_element
      (literal_value (keyed_element key: (literal_element (identifier) @variable)))))
  ]))

; … and where the file declares the type in front of it as a map.
(type_spec name: (type_identifier) @variable.where type: (map_type))
(composite_literal
  type: (type_identifier) @variable.given
  body: (literal_value (keyed_element key: (literal_element (identifier) @variable))))
