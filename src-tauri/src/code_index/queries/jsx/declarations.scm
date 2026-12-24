
; --- JSX tags
; `<AuricIcon />` reads the variable `AuricIcon`, and the grammar gives the tag
; name the same node kind as any other name. A lower-case tag is an HTML
; element, and `svg:rect` is one with a namespace.

((jsx_opening_element name: (identifier) @ignore)
  (#match? @ignore "^[a-z]"))

((jsx_closing_element name: (identifier) @ignore)
  (#match? @ignore "^[a-z]"))

((jsx_self_closing_element name: (identifier) @ignore)
  (#match? @ignore "^[a-z]"))

(jsx_namespace_name (identifier) @ignore)

; `side` in `<Square side={1} />` is a member of the component's properties.
(jsx_attribute (property_identifier) @member)
