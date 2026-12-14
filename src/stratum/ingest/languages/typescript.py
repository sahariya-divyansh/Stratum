"""TypeScript and JavaScript language adapters.

Both grammars share node shapes for the constructs we extract, so one implementation
serves both; only the grammar and the query file differ.
"""

from __future__ import annotations

import posixpath
import re
from pathlib import PurePosixPath

import tree_sitter_javascript
import tree_sitter_typescript
from tree_sitter import Language, Node

from stratum.ingest.languages.base import (
    ImportBinding,
    TreeSitterAdapter,
    clean_block_comment,
    collapse_ws,
    line_of,
    node_text,
)
from stratum.models import SymbolKind

_SOURCE_EXTENSIONS = (".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs")
_HERITAGE = re.compile(r"\b(extends|implements)\s+(.+?)(?=\s+(?:extends|implements)\b|$)")
_GENERIC_ARGS = re.compile(r"<[^<>]*>")
_WRAPPERS = ("export_statement", "lexical_declaration", "variable_declaration")


def _strip_extension(path: str) -> str:
    for ext in (".d.ts", *_SOURCE_EXTENSIONS):
        if path.endswith(ext):
            return path[: -len(ext)]
    return path


class _EcmaScriptAdapter(TreeSitterAdapter):
    def module_name(self, path: str) -> str:
        stem = _strip_extension(path)
        parts = list(PurePosixPath(stem).parts)
        if parts and parts[0] == "src" and len(parts) > 1:
            parts = parts[1:]
        if parts and parts[-1] == "index" and len(parts) > 1:
            parts = parts[:-1]
        return ".".join(parts)

    def outer_node(self, node: Node) -> Node:
        outer = node
        while outer.parent is not None and outer.parent.type == "export_statement":
            outer = outer.parent
        return outer

    def body_node(self, node: Node) -> Node | None:
        if node.type in ("lexical_declaration", "variable_declaration"):
            declarator = next(
                (c for c in node.named_children if c.type == "variable_declarator"), None
            )
            value = declarator.child_by_field_name("value") if declarator else None
            return value.child_by_field_name("body") if value is not None else None
        if node.type in ("public_field_definition", "field_definition"):
            value = node.child_by_field_name("value")
            return value.child_by_field_name("body") if value is not None else None
        if node.type == "type_alias_declaration":
            return None
        return node.child_by_field_name("body")

    def signature(self, node: Node, source: bytes) -> str:
        if node.type == "type_alias_declaration":
            text = collapse_ws(node_text(node))
            return text if len(text) <= 200 else text[:197] + "..."
        return super().signature(node, source)

    def leading_doc(self, outer: Node) -> Node | None:
        prev = outer.prev_named_sibling
        if prev is None or prev.type != "comment" or not node_text(prev).startswith("/**"):
            return None
        if prev.end_point.row < outer.start_point.row - 1:
            return None
        return prev

    def docstring(self, node: Node, outer: Node) -> str:
        doc = self.leading_doc(outer)
        return clean_block_comment(node_text(doc)) if doc is not None else ""

    def decorators(self, outer: Node) -> list[str]:
        found: list[str] = []
        stack = [outer]
        while stack:
            current = stack.pop()
            for child in current.children:
                if child.type == "decorator":
                    found.append(node_text(child).lstrip("@").strip())
                elif child.type in ("class_declaration", "abstract_class_declaration"):
                    stack.append(child)
        return found

    def bases(self, node: Node) -> list[str]:
        heritage = next((c for c in node.children if c.type == "class_heritage"), None)
        if heritage is None:
            return []
        text = collapse_ws(node_text(heritage))
        while _GENERIC_ARGS.search(text):
            text = _GENERIC_ARGS.sub("", text)
        names: list[str] = []
        for _, clause in _HERITAGE.findall(text):
            for part in clause.split(","):
                name = part.split("(")[0].strip()
                if name:
                    names.append(name)
        return names

    def class_attributes(self, node: Node) -> list[str]:
        body = node.child_by_field_name("body")
        if body is None:
            return []
        names = []
        for child in body.named_children:
            if child.type in ("public_field_definition", "field_definition", "property_signature"):
                key = child.child_by_field_name("name") or child.child_by_field_name("property")
                value = child.child_by_field_name("value")
                if key is not None and (
                    value is None or value.type not in ("arrow_function", "function_expression")
                ):
                    names.append(node_text(key))
        return names

    def refine_kind(self, kind: SymbolKind, parent: object) -> SymbolKind:
        return kind

    def _resolve_specifier(self, spec: str, path: str) -> str:
        if not spec.startswith("."):
            return spec
        joined = posixpath.normpath(posixpath.join(posixpath.dirname(path), spec))
        return self.module_name(
            joined + ".ts" if not joined.endswith(_SOURCE_EXTENSIONS) else joined
        )

    @staticmethod
    def _default_export(node: Node, module_name: str) -> list[ImportBinding]:
        """``export default X`` binds the name ``default`` in this module to ``X``."""
        if node.type != "export_statement" or not any(c.type == "default" for c in node.children):
            return []
        target = node.child_by_field_name("declaration") or node.child_by_field_name("value")
        if target is None:
            return []
        name_node = target if target.type == "identifier" else target.child_by_field_name("name")
        if name_node is None:
            return []
        return [ImportBinding("default", f"{module_name}.{node_text(name_node)}", line_of(node))]

    def imports(self, node: Node, module_name: str, path: str) -> list[ImportBinding]:
        source_node = node.child_by_field_name("source")
        if source_node is None:
            return self._default_export(node, module_name)
        target_module = self._resolve_specifier(node_text(source_node).strip("'\"`"), path)
        line = line_of(node)
        bindings: list[ImportBinding] = []

        if node.type == "export_statement":
            clause = next((c for c in node.named_children if c.type == "export_clause"), None)
            if clause is None:
                return [ImportBinding("*", target_module, line, is_module=True)]
            for spec in clause.named_children:
                if spec.type != "export_specifier":
                    continue
                name = node_text(spec.child_by_field_name("name"))
                alias = node_text(spec.child_by_field_name("alias")) or name
                bindings.append(ImportBinding(alias, f"{target_module}.{name}", line))
            return bindings

        clause = next((c for c in node.named_children if c.type == "import_clause"), None)
        if clause is None:
            return []
        for child in clause.named_children:
            if child.type == "identifier":
                bindings.append(ImportBinding(node_text(child), f"{target_module}.default", line))
            elif child.type == "namespace_import":
                ident = next((c for c in child.named_children if c.type == "identifier"), None)
                if ident is not None:
                    bindings.append(
                        ImportBinding(node_text(ident), target_module, line, is_module=True)
                    )
            elif child.type == "named_imports":
                for spec in child.named_children:
                    if spec.type != "import_specifier":
                        continue
                    name = node_text(spec.child_by_field_name("name"))
                    alias = node_text(spec.child_by_field_name("alias")) or name
                    bindings.append(ImportBinding(alias, f"{target_module}.{name}", line))
        return bindings


class TypeScriptAdapter(_EcmaScriptAdapter):
    name = "typescript"
    extensions: tuple[str, ...] = (".ts", ".tsx", ".mts", ".cts")
    query_file = "typescript.scm"

    def __init__(self) -> None:
        self._ts = Language(tree_sitter_typescript.language_typescript())
        self._tsx = Language(tree_sitter_typescript.language_tsx())

    def language_for(self, path: str) -> Language:
        return self._tsx if path.endswith(".tsx") else self._ts


class JavaScriptAdapter(_EcmaScriptAdapter):
    name = "javascript"
    extensions: tuple[str, ...] = (".js", ".jsx", ".mjs", ".cjs")
    query_file = "javascript.scm"

    def __init__(self) -> None:
        self._language = Language(tree_sitter_javascript.language())

    def language_for(self, path: str) -> Language:
        return self._language
