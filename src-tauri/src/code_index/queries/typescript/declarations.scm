
; --- TypeScript and TSX only

; Signatures and function types have parameters and type parameters of their
; own. A namespace keeps the `var`s declared in it.
[
  (function_signature)
  (method_signature)
  (abstract_method_signature)
  (function_type)
  (constructor_type)
  (call_signature)
  (construct_signature)
  (internal_module)
  (module)
] @scope.function

[
  (abstract_class_declaration)
  (interface_declaration)
] @scope.class

; Scopes for the type parameters of an alias and the key of a mapped type.
[
  (type_alias_declaration)
  (index_signature)
] @scope.block

((required_parameter pattern: (_) @declaration.parameter)
  (#set! space "value"))
((optional_parameter pattern: (_) @declaration.parameter)
  (#set! space "value"))
((index_signature name: (identifier) @declaration.parameter)
  (#set! space "value"))

((function_signature name: (identifier) @declaration.function)
  (#set! scope "parent")
  (#set! space "value"))

((abstract_class_declaration name: (_) @declaration.class)
  (#set! scope "parent"))

((interface_declaration name: (type_identifier) @declaration.interface)
  (#set! scope "parent")
  (#set! space "type"))

((type_alias_declaration name: (type_identifier) @declaration.type)
  (#set! scope "parent")
  (#set! space "type"))

((internal_module name: (identifier) @declaration.namespace)
  (#set! scope "parent"))

((module name: (identifier) @declaration.namespace)
  (#set! scope "parent"))

(enum_declaration name: (identifier) @declaration.enum)

((type_parameter name: (type_identifier) @declaration.type_parameter)
  (#set! space "type"))
((mapped_type_clause name: (type_identifier) @declaration.type_parameter)
  (#set! space "type"))
((infer_type (type_identifier) @declaration.type_parameter)
  (#set! space "type"))

(import_require_clause (identifier) @declaration.import)

; `import Short = Outer.Inner`
(import_alias . (identifier) @declaration.import)

; A type and a value can have one name: in `(total: total)` the second one
; is the type.
(type_identifier) @reference.type

; `api.Shape` in a type: `Shape` is a member of `api`.
(nested_type_identifier
  module: (_) @member.object
  name: (type_identifier) @member)

(public_field_definition
  name: [(property_identifier) (private_property_identifier)] @member.field)

; constructor(private size: number): the parameter is a field as well.
(required_parameter
  [(accessibility_modifier) (override_modifier) "readonly"]
  pattern: (identifier) @member.field)
(method_signature name: (property_identifier) @member.method)
(abstract_method_signature name: (property_identifier) @member.method)
(property_signature name: (property_identifier) @member.property)
(enum_body name: (property_identifier) @member.enum_member)
(enum_assignment name: (property_identifier) @member.enum_member)

; The labels of a tuple type, `[x: number, y?: number]`.
(tuple_type (required_parameter name: (identifier) @ignore))
(tuple_type (optional_parameter name: (identifier) @ignore))
