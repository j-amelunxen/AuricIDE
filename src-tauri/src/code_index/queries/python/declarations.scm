; Declarations and scopes of Python. The captures and settings are described
; at the top of `queries/ecma/declarations.scm`.

; --- Scopes

[
  (function_definition)
  (lambda)
] @scope.function

; The names of a class body are known in the body and not in its methods.
(class_definition body: (block) @scope.class_body)

[
  (list_comprehension)
  (dictionary_comprehension)
  (set_comprehension)
  (generator_expression)
] @scope.block

; --- Names

(identifier) @reference

(keyword_argument name: (identifier) @ignore)

; --- Functions and classes

((function_definition name: (identifier) @declaration.function)
  (#set! scope "parent"))

(class_definition name: (identifier) @declaration.class)

; --- Parameters

(parameters (identifier) @declaration.parameter)
(lambda_parameters (identifier) @declaration.parameter)
(default_parameter name: (identifier) @declaration.parameter)
(typed_parameter . (identifier) @declaration.parameter)
(typed_default_parameter name: (identifier) @declaration.parameter)
(parameters (list_splat_pattern (identifier) @declaration.parameter))
(parameters (dictionary_splat_pattern (identifier) @declaration.parameter))
(lambda_parameters (list_splat_pattern (identifier) @declaration.parameter))
(lambda_parameters (dictionary_splat_pattern (identifier) @declaration.parameter))
(typed_parameter (list_splat_pattern (identifier) @declaration.parameter))
(typed_parameter (dictionary_splat_pattern (identifier) @declaration.parameter))

; --- Variables
;
; Python has no declaration statement: the first assignment in a scope makes
; the name, wherever it stands, and every further one uses it.

((assignment left: (_) @declaration.variable)
  (#set! again "use"))

; In a class body the value is read before the name is made: `total = total()`
; calls the function around the class.
((class_definition
  body: (block (expression_statement
    (assignment left: (identifier) @declaration.variable) @visible.after)))
  (#set! again "use"))

((for_statement left: (_) @declaration.variable)
  (#set! again "use"))

((for_in_clause left: (_) @declaration.variable)
  (#set! again "use"))

; with open(path) as handle, except ValueError as problem
((as_pattern alias: (as_pattern_target (identifier) @declaration.variable))
  (#set! again "use"))

; (size := len(items))
((named_expression name: (identifier) @declaration.variable)
  (#set! again "use"))

[
  (pattern_list)
  (tuple_pattern)
  (list_pattern)
  (list_splat_pattern)
] @pattern

(pattern_list (identifier) @pattern.name)
(tuple_pattern (identifier) @pattern.name)
(list_pattern (identifier) @pattern.name)
(list_splat_pattern (identifier) @pattern.name)

(global_statement (identifier) @global)
(nonlocal_statement (identifier) @nonlocal)

; --- Imports

; import shapes.circle: the name is `shapes`
(import_statement name: (dotted_name . (identifier) @declaration.import))
(import_statement name: (dotted_name (identifier) (identifier) @ignore))
(import_statement
  name: (aliased_import
    name: (dotted_name (identifier) @ignore)
    alias: (identifier) @declaration.import))

(import_from_statement module_name: (dotted_name (identifier) @ignore))
(import_from_statement module_name: (relative_import (dotted_name (identifier) @ignore)))
(import_from_statement name: (dotted_name (identifier) @declaration.import))
(import_from_statement
  name: (aliased_import
    name: (dotted_name (identifier) @ignore)
    alias: (identifier) @declaration.import))

; --- Members

(attribute attribute: (identifier) @member)

(attribute
  object: (identifier) @member.object
  attribute: (identifier) @member)

; app.settings.LIMIT: `app.settings` may be a module, and so may a longer
; path of plain names.
((attribute
  object: (attribute) @member.path
  attribute: (identifier) @member)
  (#match? @member.path "^[\\w.]+$")
  (#not-match? @member.path "^self\\."))

; A method or attribute of a class is a name of the class body and a member
; for everything outside of it.
(class_definition
  body: (block (function_definition name: (identifier) @member.method)))

(class_definition
  body: (block (decorated_definition
    definition: (function_definition name: (identifier) @member.method))))

(class_definition
  body: (block (expression_statement (assignment left: (identifier) @member.field))))

; self.total = 0
((assignment
  left: (attribute
    object: (identifier) @_self
    attribute: (identifier) @member.field))
  (#eq? @_self "self"))
