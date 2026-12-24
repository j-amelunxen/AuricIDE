; Declarations and scopes of Rust. The captures and settings are described at
; the top of `queries/ecma/declarations.scm`.

; --- Scopes

[
  (function_item)
  (function_signature_item)
  (closure_expression)
] @scope.function

; Items that can have type parameters of their own, and everything that
; keeps the names of a pattern to itself.
[
  (struct_item)
  (enum_item)
  (union_item)
  (trait_item)
  (impl_item)
  (type_item)
  (block)
  (match_arm)
  (for_expression)
  (if_expression)
  (while_expression)
] @scope.block

(mod_item body: (declaration_list) @scope.block)

; --- Names

(identifier) @reference
(type_identifier) @reference

((identifier) @ignore (#eq? @ignore "Self"))
((type_identifier) @ignore (#eq? @ignore "Self"))
(lifetime (identifier) @ignore)
(label (identifier) @ignore)

; --- Items
;
; An item is known in its whole block, above its line as well. Functions,
; constants and type aliases of an `impl` or a trait belong to a type and are
; members, so the free ones are named by where they stand.

((source_file (function_item name: (identifier) @declaration.function))
  (#set! scope "parent"))
((mod_item body: (declaration_list (function_item name: (identifier) @declaration.function)))
  (#set! scope "parent"))
((block (function_item name: (identifier) @declaration.function))
  (#set! scope "parent"))

((source_file (type_item name: (type_identifier) @declaration.type))
  (#set! scope "parent"))
((mod_item body: (declaration_list (type_item name: (type_identifier) @declaration.type)))
  (#set! scope "parent"))
((block (type_item name: (type_identifier) @declaration.type))
  (#set! scope "parent"))

(source_file (const_item name: (identifier) @declaration.constant))
(mod_item body: (declaration_list (const_item name: (identifier) @declaration.constant)))
(block (const_item name: (identifier) @declaration.constant))

((struct_item name: (type_identifier) @declaration.struct)
  (#set! scope "parent"))
((union_item name: (type_identifier) @declaration.struct)
  (#set! scope "parent"))
((enum_item name: (type_identifier) @declaration.enum)
  (#set! scope "parent"))
((trait_item name: (type_identifier) @declaration.trait)
  (#set! scope "parent"))

(static_item name: (identifier) @declaration.static)
(mod_item name: (identifier) @declaration.module)
(macro_definition name: (identifier) @declaration.macro)

(type_parameter name: (type_identifier) @declaration.type_parameter)
(const_parameter name: (identifier) @declaration.parameter)

; --- Parameters

(parameter pattern: (_) @declaration.parameter)
(closure_parameters (_) @declaration.parameter)

; --- Variables
;
; A `let` is known from the end of its statement on, so the value on its right
; still means an earlier variable of the same name.

(let_declaration pattern: (_) @declaration.variable) @visible.after

; if let Some(value) = value, while let Some(next) = queue.pop()
(let_condition
  pattern: [
    (tuple_pattern)
    (tuple_struct_pattern)
    (struct_pattern)
    (slice_pattern)
    (reference_pattern)
    (ref_pattern)
    (mut_pattern)
    (captured_pattern)
    (or_pattern)
  ] @declaration.variable) @visible.after

((let_condition pattern: (identifier) @declaration.variable) @visible.after
  (#match? @declaration.variable "^[a-z_]"))

; for entry in entries: the loop variable starts behind `entries`.
(for_expression
  pattern: (_) @declaration.variable
  value: (_) @visible.after)

(match_pattern
  . [
    (tuple_pattern)
    (tuple_struct_pattern)
    (struct_pattern)
    (slice_pattern)
    (reference_pattern)
    (ref_pattern)
    (mut_pattern)
    (captured_pattern)
    (or_pattern)
  ] @declaration.variable)

; A capital first letter is a variant or a constant that is matched against.
((match_pattern . (identifier) @declaration.variable)
  (#match? @declaration.variable "^[a-z_]"))

[
  (tuple_pattern)
  (tuple_struct_pattern)
  (struct_pattern)
  (field_pattern)
  (slice_pattern)
  (reference_pattern)
  (ref_pattern)
  (mut_pattern)
  (captured_pattern)
  (or_pattern)
] @pattern

((identifier) @pattern.name
  (#match? @pattern.name "^[a-z_]"))

(field_pattern name: (shorthand_field_identifier) @pattern.name)

; --- Imports

(use_declaration argument: (scoped_identifier name: (identifier) @declaration.import))
(use_declaration argument: (use_as_clause alias: (identifier) @declaration.import))
(use_list (identifier) @declaration.import)
(use_list (scoped_identifier name: (identifier) @declaration.import))
(use_list (use_as_clause alias: (identifier) @declaration.import))

; use super::tools::{self}: the name is `tools`
(scoped_use_list
  path: [
    (identifier) @declaration.import
    (scoped_identifier name: (identifier) @declaration.import)
  ]
  list: (use_list (self)))

; What a path in a list starts with continues the path in front of the list
; and names no variable.
(use_as_clause path: (identifier) @ignore)
(use_list (scoped_identifier path: (identifier) @ignore))
(use_list (scoped_identifier path: (scoped_identifier path: (identifier) @ignore)))
(use_list (scoped_use_list path: (identifier) @ignore))
(use_list (use_as_clause path: (scoped_identifier path: (identifier) @ignore)))

; --- Members

(field_declaration name: (field_identifier) @member.field)
(enum_variant name: (identifier) @member.variant)

(impl_item
  body: (declaration_list (function_item name: (identifier) @member.method)))
(trait_item
  body: (declaration_list (function_item name: (identifier) @member.method)))
(trait_item
  body: (declaration_list (function_signature_item name: (identifier) @member.method)))
(impl_item
  body: (declaration_list (const_item name: (identifier) @member.constant)))
(trait_item
  body: (declaration_list (const_item name: (identifier) @member.constant)))

(field_expression field: (field_identifier) @member)
(field_expression
  value: (identifier) @member.object
  field: (field_identifier) @member)
(field_initializer field: (field_identifier) @member)
(field_pattern name: (field_identifier) @member)

; Point { width } fills the field from the variable of its name, and the
; same in a pattern reads the field into one.
((shorthand_field_initializer (identifier) @member)
  (#set! also "variable"))
((field_pattern name: (shorthand_field_identifier) @member)
  (#set! also "variable"))

; Tone::Dark, circle::unit()
(scoped_identifier name: (identifier) @member)
(scoped_identifier
  path: (identifier) @member.object
  name: (identifier) @member)
(scoped_type_identifier name: (type_identifier) @member)
(scoped_type_identifier
  path: (identifier) @member.object
  name: (type_identifier) @member)

; crate::shapes::SIDES: what stands in front may be a module.
(scoped_identifier
  path: [(scoped_identifier) (crate) (super) (self)] @member.path
  name: (identifier) @member)
(scoped_type_identifier
  path: [(scoped_identifier) (crate) (super) (self)] @member.path
  name: (type_identifier) @member)

; --- Macro calls
;
; The grammar reads the arguments of a macro as loose tokens. A name in
; them is a name; one behind a dot or a path separator is a member.
((token_tree _ @_before . (identifier) @member)
  (#any-of? @_before "." "::"))

; tools::hammer(): the first name of a path is what the member belongs to.
((token_tree
  _ @_before
  . (identifier) @member.object
  . "::"
  . (identifier) @member)
  (#not-eq? @_before "::"))

; crate::tools::hammer, shapes::circle::unit: what stands in front may be a
; module. A single name in front is the object above.
(token_tree
  [(crate) (super) (self)] @member.path
  . "::"
  . ([(identifier) (super)] @member.path . "::")*
  . (identifier) @member)
(token_tree
  (identifier) @member.path
  . "::"
  . ((identifier) @member.path . "::")+
  . (identifier) @member)

; Point { width: 3 }: a name in front of a colon is a field or the label of
; an argument. Behind `let` and its like it is a name with a type.
((token_tree _ @_before . (identifier) @member . ":")
  (#not-any-of? @_before "let" "mut" "ref" "static" "const" "|"))

; A closure in the arguments has parameters of its own. A bar opens a
; closure where no value stands in front of it. The parameters are known in
; the bracket the closure stands in, from the bar on.
(token_tree) @scope.block

((token_tree
  _ @_before
  . "|" @visible.after
  . (identifier) @declaration.parameter
  . ["|" "," ":"])
  (#any-of? @_before "(" "[" "{" "," "=" ";" ":" "=>" "move" "return"))

((token_tree
  _ @_before
  . "|" @visible.after
  . (identifier)
  . ","
  . (identifier) @declaration.parameter
  . ["|" "," ":"])
  (#any-of? @_before "(" "[" "{" "," "=" ";" ":" "=>" "move" "return"))

((token_tree
  _ @_before
  . "|" @visible.after
  . (identifier)
  . ","
  . (identifier)
  . ","
  . (identifier) @declaration.parameter
  . ["|" "," ":"])
  (#any-of? @_before "(" "[" "{" "," "=" ";" ":" "=>" "move" "return"))

; |(key, value)| and |&(key, value)|
((token_tree
  _ @_before
  . "|" @visible.after
  . "&"?
  . (token_tree (identifier) @declaration.parameter)
  . "|")
  (#any-of? @_before "(" "[" "{" "," "=" ";" ":" "=>" "move" "return")
  (#set! scope "parent"))

; println!("{name}"): a string right in the round brackets of a macro call
; may be its format string, and a format string uses the names in its braces.
(macro_invocation
  (token_tree
    . "("
    [
      (string_literal (string_content) @reference.braced)
      (raw_string_literal (string_content) @reference.braced)
    ]))
(token_tree
  (identifier)
  . "!"
  . (token_tree
    . "("
    [
      (string_literal (string_content) @reference.braced)
      (raw_string_literal (string_content) @reference.braced)
    ]))
