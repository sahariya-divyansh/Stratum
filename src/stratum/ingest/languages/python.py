"""Python language adapter."""

from __future__ import annotations

import inspect
from pathlib import PurePosixPath

import tree_sitter_python
from tree_sitter import Language, Node

from stratum.ingest.languages.base import (
    ImportBinding,
    TreeSitterAdapter,
    line_of,
    node_text,
)

_STRING_PREFIXES = "rRbBuUfF"


def _strip_string_literal(raw: str) -> str:
    text = raw.lstrip(_STRING_PREFIXES)
    for quote in ('"""', "'''", '"', "'"):
        if text.startswith(quote) and text.endswith(quote) and len(text) >= 2 * len(quote):
            return inspect.cleandoc(text[len(quote) : -len(quote)])
    return text


class PythonAdapter(TreeSitterAdapter):
    name = "python"
    extensions: tuple[str, ...] = (".py", ".pyi")
    query_file = "python.scm"

    def __init__(self) -> None:
        self._language = Language(tree_sitter_python.language())

    def language_for(self, path: str) -> Language:
        return self._language

    def module_name(self, path: str) -> str:
        parts = list(PurePosixPath(path).with_suffix("").parts)
        if parts and parts[0] == "src":
            parts = parts[1:]
        if parts and parts[-1] == "__init__":
            parts = parts[:-1]
        return ".".join(parts)

    def outer_node(self, node: Node) -> Node:
        parent = node.parent
        if parent is not None and parent.type == "decorated_definition":
            return parent
        return node

    def body_node(self, node: Node) -> Node | None:
        return node.child_by_field_name("body")

    def docstring(self, node: Node, outer: Node) -> str:
        body = self.body_node(node)
        if body is None or not body.named_children:
            return ""
        first = body.named_children[0]
        if first.type == "expression_statement" and first.named_children:
            expr = first.named_children[0]
            if expr.type == "string":
                return _strip_string_literal(node_text(expr))
        return ""

    def decorators(self, outer: Node) -> list[str]:
        if outer.type != "decorated_definition":
            return []
        return [
            node_text(child).lstrip("@").strip()
            for child in outer.named_children
            if child.type == "decorator"
        ]

    def bases(self, node: Node) -> list[str]:
        args = node.child_by_field_name("superclasses")
        if args is None:
            return []
        return [
            node_text(child)
            for child in args.named_children
            if child.type in ("identifier", "attribute")
        ]

    def class_attributes(self, node: Node) -> list[str]:
        body = self.body_node(node)
        if body is None:
            return []
        names: list[str] = []
        for stmt in body.named_children:
            if stmt.type == "expression_statement" and stmt.named_children:
                expr = stmt.named_children[0]
                if expr.type == "assignment":
                    left = expr.child_by_field_name("left")
                    if left is not None and left.type == "identifier":
                        names.append(node_text(left))
        init = next(
            (
                fn
                for fn in self._methods(body)
                if node_text(fn.child_by_field_name("name")) == "__init__"
            ),
            None,
        )
        if init is not None:
            names.extend(self._self_assignments(init))
        return list(dict.fromkeys(names))

    @staticmethod
    def _methods(body: Node) -> list[Node]:
        methods = []
        for stmt in body.named_children:
            target = stmt
            if stmt.type == "decorated_definition":
                target = stmt.child_by_field_name("definition") or stmt
            if target.type == "function_definition":
                methods.append(target)
        return methods

    @staticmethod
    def _self_assignments(fn: Node) -> list[str]:
        names: list[str] = []
        stack = [fn]
        while stack:
            current = stack.pop()
            if current.type == "assignment":
                left = current.child_by_field_name("left")
                if left is not None and left.type == "attribute":
                    obj = left.child_by_field_name("object")
                    attr = left.child_by_field_name("attribute")
                    if node_text(obj) == "self" and attr is not None:
                        names.append(node_text(attr))
            stack.extend(reversed(current.named_children))
        return names

    def _package(self, module_name: str, path: str) -> list[str]:
        parts = module_name.split(".") if module_name else []
        is_package = PurePosixPath(path).stem == "__init__"
        return parts if is_package else parts[:-1]

    def _absolute(self, relative: Node, module_name: str, path: str) -> str:
        text = node_text(relative)
        level = len(text) - len(text.lstrip("."))
        remainder = text[level:]
        package = self._package(module_name, path)
        if level > 1:
            package = package[: max(0, len(package) - (level - 1))]
        return ".".join([*package, remainder] if remainder else package)

    def imports(self, node: Node, module_name: str, path: str) -> list[ImportBinding]:
        line = line_of(node)
        bindings: list[ImportBinding] = []
        if node.type == "import_statement":
            for child in node.named_children:
                if child.type == "dotted_name":
                    dotted = node_text(child)
                    bindings.append(ImportBinding(dotted, dotted, line, is_module=True))
                    head = dotted.split(".", 1)[0]
                    if head != dotted:
                        bindings.append(ImportBinding(head, head, line, is_module=True))
                elif child.type == "aliased_import":
                    target = node_text(child.child_by_field_name("name"))
                    alias = node_text(child.child_by_field_name("alias"))
                    bindings.append(ImportBinding(alias, target, line, is_module=True))
            return bindings

        module_node = node.child_by_field_name("module_name")
        if module_node is None:
            return bindings
        if module_node.type == "relative_import":
            source_module = self._absolute(module_node, module_name, path)
        else:
            source_module = node_text(module_node)
        if any(child.type == "wildcard_import" for child in node.named_children):
            return [ImportBinding("*", source_module, line, is_module=True)]
        for child in node.children_by_field_name("name"):
            if child.type == "aliased_import":
                name = node_text(child.child_by_field_name("name"))
                local = node_text(child.child_by_field_name("alias"))
            else:
                name = local = node_text(child)
            target = f"{source_module}.{name}" if source_module else name
            bindings.append(ImportBinding(local, target, line))
        return bindings
