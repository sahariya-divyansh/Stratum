; Definitions
(function_declaration
  name: (identifier) @name) @definition.function

(generator_function_declaration
  name: (identifier) @name) @definition.function

(class_declaration
  name: (identifier) @name) @definition.class

(method_definition
  name: [(property_identifier) (private_property_identifier)] @name) @definition.method

(field_definition
  property: (property_identifier) @name
  value: [(arrow_function) (function_expression)]) @definition.method

(lexical_declaration
  (variable_declarator
    name: (identifier) @name
    value: [(arrow_function) (function_expression)])) @definition.function

(variable_declaration
  (variable_declarator
    name: (identifier) @name
    value: [(arrow_function) (function_expression)])) @definition.function

; Calls
(call_expression
  function: [
    (identifier) @call.name
    (member_expression
      object: (_) @call.receiver
      property: [(property_identifier) (private_property_identifier)] @call.name)
  ]) @call

(new_expression
  constructor: [
    (identifier) @call.name
    (member_expression
      object: (_) @call.receiver
      property: (property_identifier) @call.name)
  ]) @call

; Imports, re-exports, and default exports
(import_statement) @import
(export_statement) @import
