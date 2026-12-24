; Declarations and scopes that JavaScript, JSX, TypeScript and TSX share. Each
; of those languages adds its own file to this one.
;
; The captures:
;   @scope.function, @scope.class, @scope.block
;       a node that opens a scope. The file is a scope without being captured.
;   @declaration.<kind>
;       a name that is declared here, or a destructuring pattern that holds
;       such names. <kind> says what it is: variable, function, import, …
;   @pattern, @pattern.name
;       the nodes a destructuring pattern is made of, and the places in them
;       that bind a name. A @pattern.name is a declaration when the way up to
;       a @declaration node leads through @pattern nodes only.
;   @scope.class_body
;       a scope whose names are known to the code right in it and not inside
;       the functions in it: the body of a Python class
;   @reference, @reference.type
;       every node that can name a variable or a type. One that is not
;       declared where it stands refers to the nearest declaration around it.
;       @reference.type is a name where only a type can stand.
;   @reference.braced
;       a string that names variables between braces, as a format string
;       does: `{name}` and `{name:>8}` use `name`. `{{name}}`, `{}` and `{0}`
;       name nothing.
;   @ignore
;       a node that names something else and declares nothing: the exported
;       name in `export { local as exported }`, an HTML tag, `_` in Go.
;   @visible.after
;       a node of the same match as a declaration. The name is known from the
;       end of that node on, and a use above it means an earlier declaration:
;       `let` in Rust. Without it a name is known in its whole scope.
;   @global, @nonlocal
;       a name that a scope takes from the file's outermost scope, or from the
;       nearest scope around it that has it, although it assigns to it
;   @member, @member.<kind>, @member.object
;       a name that belongs to an object: `total` in `box.total`. Nothing here
;       knows what the object is, so a member is found by its spelling.
;       @member.<kind> is one that is declared where it stands (method, field,
;       …), @member one that is used, and @member.object what stands in front
;       of the dot. @member.path is what stands in front when that is a path
;       an import could name, as `crate::shapes` in `crate::shapes::SIDES`.
;       Where the path is not one node, each of its pieces is captured and
;       the path reaches from the first to the last.
;       A node can be a declaration and a declared member at once. A key in
;       an object literal is a member too: it names the member it fills.
;   @variable
;       a name that is a variable although another pattern reads it as a
;       member: a key in a map literal of Go is an expression and no field.
;       With a @variable.given in its match it is one only when the file has
;       a @variable.where of the same text: the type name in front of the
;       literal, and the name of a type the file declares as a map.
;   @_anything
;       a capture that only a predicate of its pattern reads
;
; A declaration goes into the scope right around its name. Two settings move it:
;   (#set! scope "function")  the nearest function, or the file: `var`
;   (#set! scope "parent")    the scope around the node that opens the innermost
;                             one: the name of a function is known outside it
; Two more say how a name is read:
;   (#set! again "use")       where the scope has the name already, this place
;                             uses it and declares nothing: an assignment in
;                             Python, `:=` in Go
;   (#set! part "last")       the name is what follows the last `/` of the
;                             node: the package an import path ends with
;   (#set! also "variable")   the @member of this pattern stays the variable
;                             it is as well: `total` in `{ total }` reads the
;                             variable and names the member it fills
; Where types are kept apart from values, a type and a value can have one
; name in one scope. A declaration says which of the two it is, and a use
; means the nearest declaration that can stand where it stands:
;   (#set! space "type")      the name is a type and nothing else: an alias,
;                             an interface, a type parameter
;   (#set! space "value")     the name is a value and nothing else: a
;                             variable, a parameter, a function
; A declaration that says neither is both, as a class is.

; --- Scopes

[
  (function_declaration)
  (generator_function_declaration)
  (function_expression)
  (generator_function)
  (arrow_function)
  (method_definition)
  (class_static_block)
] @scope.function

[
  (class_declaration)
  (class)
] @scope.class

[
  (statement_block)
  (for_statement)
  (for_in_statement)
  (catch_clause)
  (switch_body)
] @scope.block

; --- Variables

((lexical_declaration
  (variable_declarator name: (_) @declaration.variable))
  (#set! space "value"))

((variable_declaration
  (variable_declarator name: (_) @declaration.variable))
  (#set! scope "function")
  (#set! space "value"))

((for_in_statement
  kind: ["let" "const"]
  left: (_) @declaration.variable)
  (#set! space "value"))

((for_in_statement
  kind: "var"
  left: (_) @declaration.variable)
  (#set! scope "function")
  (#set! space "value"))

((catch_clause parameter: (_) @declaration.variable)
  (#set! space "value"))

; --- Functions and classes

((function_declaration name: (identifier) @declaration.function)
  (#set! scope "parent")
  (#set! space "value"))

((generator_function_declaration name: (identifier) @declaration.function)
  (#set! scope "parent")
  (#set! space "value"))

((class_declaration name: (_) @declaration.class)
  (#set! scope "parent"))

; The name of a function or class expression is known only inside it.
((function_expression name: (identifier) @declaration.function)
  (#set! space "value"))
((generator_function name: (identifier) @declaration.function)
  (#set! space "value"))
(class name: (_) @declaration.class)

((arrow_function parameter: (identifier) @declaration.parameter)
  (#set! space "value"))

; --- Imports and exports

(import_clause (identifier) @declaration.import)
(namespace_import (identifier) @declaration.import)
(import_specifier name: (identifier) @declaration.import !alias)

; In `import { original as local }` the first name belongs to the other file.
(import_specifier
  name: (identifier) @ignore
  alias: (identifier) @declaration.import)

(export_specifier alias: (identifier) @ignore)
(namespace_export (identifier) @ignore)

; `export { name } from './other'` passes a name on that this file never has.
(export_statement
  (export_clause (export_specifier name: (identifier) @ignore))
  source: (string))

; --- Destructuring patterns

[
  (object_pattern)
  (array_pattern)
  (pair_pattern)
  (rest_pattern)
  (assignment_pattern)
  (object_assignment_pattern)
] @pattern

(object_pattern (shorthand_property_identifier_pattern) @pattern.name)
(object_assignment_pattern left: (shorthand_property_identifier_pattern) @pattern.name)
(pair_pattern value: (identifier) @pattern.name)
(array_pattern (identifier) @pattern.name)
(rest_pattern (identifier) @pattern.name)
(assignment_pattern left: (identifier) @pattern.name)

; --- Names
; Property names, object keys and labels have node kinds of their own, so they
; are not in this list. `{ total }` is: the shorthand reads the variable.

[
  (identifier)
  (shorthand_property_identifier)
  (shorthand_property_identifier_pattern)
] @reference

; --- Members

(member_expression
  object: (_) @member.object
  property: [(property_identifier) (private_property_identifier)] @member)

((method_definition
  name: [(property_identifier) (private_property_identifier)] @member.method)
  (#not-eq? @member.method "constructor"))

; (await import('./panel')).openPanel: a member of the file the path names.
(member_expression
  object: (parenthesized_expression (await_expression (call_expression
    function: (import)
    arguments: (arguments . (string (string_fragment) @member.path) .))))
  property: (property_identifier) @member)

; A key names the member it fills or reads: `total` in `{ total: 1 }` and in
; `const { total: sum } = box`. Whose member it is, nothing here knows.
(pair key: (property_identifier) @member)
(pair_pattern key: (property_identifier) @member)

; The short forms name the member and the variable of the same spelling.
([
  (shorthand_property_identifier)
  (shorthand_property_identifier_pattern)
] @member
  (#set! also "variable"))

; --- CommonJS

; exports.level = function () {}: a value that is made where it is exported
; has no other name than the property. `exports.level = level` names a
; variable and is an export of that one.
((assignment_expression
  left: (member_expression
    object: (identifier) @_exports
    property: (property_identifier) @declaration.property @reference)
  right: (_) @_value)
  (#eq? @_exports "exports")
  (#not-match? @_value "^[A-Za-z_$][A-Za-z0-9_$]*$"))

((assignment_expression
  left: (member_expression
    object: (member_expression
      object: (identifier) @_module
      property: (property_identifier) @_exports)
    property: (property_identifier) @declaration.property @reference)
  right: (_) @_value)
  (#eq? @_module "module")
  (#eq? @_exports "exports")
  (#not-match? @_value "^[A-Za-z_$][A-Za-z0-9_$]*$"))
