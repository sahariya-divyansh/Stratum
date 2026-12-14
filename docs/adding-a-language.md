# Adding a language

A language needs one adapter class and one tree-sitter query file. The shared engine in
`src/stratum/ingest/languages/base.py` does the rest: it runs the query, builds symbols with
qualified names and parents, records call sites per enclosing symbol, and hands import
statements to the adapter. Chunking, the graph, resolution, search and the API then work
unchanged.

This page walks through Java as an example. The adapter and query below were run against a
two-file Java project through the real indexer: it produced the expected symbols and
chunks, resolved the cross-file call `Cart.total -> Pricing.applyTax` through the import,
and answered "What calls applyTax?" from the graph.

## 1. Add the grammar

Tree-sitter grammars are published as Python wheels. Check the latest version on PyPI and
add it with a range in `pyproject.toml`:

```bash
uv add "tree-sitter-java>=0.23,<0.24"
```

Add the module to the `ignore_missing_imports` override for mypy in `pyproject.toml`
(grammar wheels ship without type hints).

## 2. Write the query

Create `src/stratum/ingest/languages/queries/java.scm`. The engine only looks at capture
names:

| Capture | Meaning |
|---|---|
| `@definition.<kind>` + `@name` | a symbol of kind `function`, `method`, `class`, `interface` or `type`; `@name` is its name node |
| `@call` + `@call.name` (+ optional `@call.receiver`) | a call site; the receiver is the text before the dot |
| `@import` | an import statement, passed to the adapter's `imports()` hook |

Use the grammar's `node-types.json`, or parse a sample with `tree_sitter` and print
`tree.root_node` to see node and field names.

```scheme
; Definitions
(class_declaration
  name: (identifier) @name) @definition.class

(interface_declaration
  name: (identifier) @name) @definition.interface

(method_declaration
  name: (identifier) @name) @definition.method

(constructor_declaration
  name: (identifier) @name) @definition.method

; Calls: foo(), obj.foo(), new Foo()
(method_invocation
  object: (_)? @call.receiver
  name: (identifier) @call.name) @call

(object_creation_expression
  type: (type_identifier) @call.name) @call

; Imports
(import_declaration) @import
```

Constructor calls (`new Pricing()`) are captured as calls to the class, which is how the
Python and TypeScript adapters treat instantiation too.

## 3. Write the adapter

Create `src/stratum/ingest/languages/java.py`. Subclass `TreeSitterAdapter` and implement
the hooks:

| Hook | Returns |
|---|---|
| `language_for(path)` | the `tree_sitter.Language` for a file (TypeScript uses this to pick the TSX grammar) |
| `module_name(path)` | the dotted name that prefixes qualified names in this file |
| `outer_node(node)` | the node whose range covers decorators or export keywords |
| `body_node(node)` | the body, used for signatures (text before the body) and statement-level splitting |
| `leading_doc(outer)` | optional: a doc comment directly above the definition, which becomes part of its range |
| `docstring(node, outer)` | the documentation text |
| `decorators(outer)` | decorator or annotation texts; recorded as `REFERENCES` edges |
| `bases(node)` | base class and interface names, for `INHERITS` edges |
| `class_attributes(node)` | field names, shown in class summary chunks |
| `imports(node, module, path)` | `ImportBinding(local_name, target, line, is_module)` values |

```python
"""Java language adapter."""

from __future__ import annotations

from pathlib import PurePosixPath

import tree_sitter_java
from tree_sitter import Language, Node

from stratum.ingest.languages.base import (
    ImportBinding,
    TreeSitterAdapter,
    clean_block_comment,
    line_of,
    node_text,
)

_SOURCE_ROOTS = ("src/main/java/", "src/test/java/", "src/")


class JavaAdapter(TreeSitterAdapter):
    name = "java"
    extensions: tuple[str, ...] = (".java",)
    query_file = "java.scm"

    def __init__(self) -> None:
        self._language = Language(tree_sitter_java.language())

    def language_for(self, path: str) -> Language:
        return self._language

    def module_name(self, path: str) -> str:
        # The package, from the directory layout. Classes then get the names Java code
        # imports them by: com.shop.Cart rather than com.shop.Cart.Cart.
        for root in _SOURCE_ROOTS:
            if path.startswith(root):
                path = path[len(root) :]
                break
        return ".".join(PurePosixPath(path).parent.parts)

    def outer_node(self, node: Node) -> Node:
        return node  # annotations live inside the declaration's `modifiers` child

    def body_node(self, node: Node) -> Node | None:
        return node.child_by_field_name("body")

    def docstring(self, node: Node, outer: Node) -> str:
        prev = outer.prev_named_sibling
        if prev is not None and prev.type == "block_comment" and node_text(prev).startswith("/**"):
            return clean_block_comment(node_text(prev))
        return ""

    def decorators(self, outer: Node) -> list[str]:
        modifiers = next((c for c in outer.named_children if c.type == "modifiers"), None)
        if modifiers is None:
            return []
        return [
            node_text(c).lstrip("@")
            for c in modifiers.named_children
            if c.type in ("marker_annotation", "annotation")
        ]

    def bases(self, node: Node) -> list[str]:
        names: list[str] = []
        for field in ("superclass", "interfaces"):
            clause = node.child_by_field_name(field)
            if clause is not None:
                stack = [clause]
                while stack:
                    current = stack.pop()
                    if current.type == "type_identifier":
                        names.append(node_text(current))
                    stack.extend(current.named_children)
        return sorted(set(names), key=names.index)

    def class_attributes(self, node: Node) -> list[str]:
        body = self.body_node(node)
        if body is None:
            return []
        names = []
        for member in body.named_children:
            if member.type == "field_declaration":
                for decl in member.children_by_field_name("declarator"):
                    names.append(node_text(decl.child_by_field_name("name")))
        return names

    def imports(self, node: Node, module_name: str, path: str) -> list[ImportBinding]:
        text = node_text(node).removeprefix("import").removesuffix(";").strip()
        if text.startswith("static "):
            text = text.removeprefix("static ").strip()
        if text.endswith(".*"):
            return [ImportBinding("*", text[:-2], line_of(node), is_module=True)]
        return [ImportBinding(text.rsplit(".", 1)[-1], text, line_of(node))]
```

Three choices in this adapter matter for retrieval quality:

- **Module names follow how code refers to symbols.** Java imports classes by
  `package.Class`, so the module name is the package and a class in `com/shop/Cart.java`
  becomes `com.shop.Cart`. With the file stem included it would be `com.shop.Cart.Cart`, and
  imports would point at the module instead of the class.
- **Doc comments travel with their definition.** `leading_doc` returns the Javadoc block
  above a declaration so the chunker never puts it in the previous chunk. The TypeScript
  adapter does the same for JSDoc; Python docstrings are inside the body already.
- **Methods are nested in classes** in the syntax tree, so the engine assigns parents and
  qualified names (`com.shop.Cart.total`) without extra work. For languages where methods
  are declared outside their type (Go's receivers, Rust's `impl` blocks), `module_name` and
  the query alone are not enough: the adapter has to attach methods to their receiver type.

## 4. Register it

In `src/stratum/ingest/languages/__init__.py`, map the extension and return the adapter:

```python
_EXTENSIONS: dict[str, str] = {
    ...
    ".java": "java",
}


@cache
def get_adapter(language: str) -> LanguageAdapter:
    ...
    if language == "java":
        from stratum.ingest.languages.java import JavaAdapter

        return JavaAdapter()
```

Add the language to `_FENCE_LANG` in `retrieval/context.py` so excerpts get the right code
fence. Files with the extension are now parsed, chunked and graphed on the next index run.

## 5. Test it

Add a small project under `tests/fixtures/` (or extend `sample_repo`) and cover:

- symbols: names, kinds, qualified names, line ranges including doc comments;
- docstrings, signatures and annotations;
- imports, including wildcard imports (`ImportBinding("*", "java.util", ...)`);
- resolved edges for a same-class call, an imported call and a subclass;
- a routed question end to end (`What calls ...?`) through `Services`.

`tests/unit/test_languages.py` and `tests/unit/test_resolver.py` have the Python and
TypeScript equivalents to copy from.

## Known gaps to check for a new language

Running the example surfaced two gaps that the resolver's rules do not cover for Java:

- **Implicit `this`.** In Java a bare call to `subtotal()` inside a method means
  `this.subtotal()`. The resolver treats bare names as functions in scope or in the module,
  so these calls stay unresolved unless the method name is unique in the repository. An
  adapter could rewrite bare calls inside methods to receiver `this` to get the same-class
  rule.
- **External supertypes.** `extends BaseCart implements Iterable<Item>` produces
  `INHERITS` edges only for types defined in the repository; the rest stay unresolved by
  design.

Then run the benchmark on a repository in the new language before calling support done:
add it to `eval/datasets/repos.yaml`, extend `eval/build_dataset.py` if the language needs
its own fact extraction, and compare the per-intent tables with the existing languages.
