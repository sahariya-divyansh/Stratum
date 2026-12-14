; Definitions
(function_definition
  name: (identifier) @name) @definition.function

(class_definition
  name: (identifier) @name) @definition.class

; Calls: plain names and attribute access (obj.method(...))
(call
  function: [
    (identifier) @call.name
    (attribute
      object: (_) @call.receiver
      attribute: (identifier) @call.name)
  ]) @call

; Imports
(import_statement) @import
(import_from_statement) @import
