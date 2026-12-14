"""Heuristic name resolution for call, inheritance, reference, and import edges.

Without type information a call site ``x.send()`` names a method, not a definition. The
resolver tries increasingly weak evidence and records how strong the winning evidence was:

==========================  ==========  ===============================================
Rule                        Confidence  Applies to
==========================  ==========  ===============================================
enclosing function scope    0.95        bare names defined in an enclosing function
same class                  0.90        ``self.x`` / ``cls.x`` / ``this.x``
inherited from a base       0.80        ``self.x`` found on a resolved base class
explicit import             0.90        names or receivers bound by an import
same module                 0.85        names defined at the top of the current module
unique global name          0.50        exactly one function/class with that name
unique global method        0.35        ``obj.x`` where exactly one method is named ``x``
==========================  ==========  ===============================================

Anything ambiguous stays unresolved (``dst_id=None``) rather than guessed. Re-exports are
followed up to a few hops through ``from x import y`` bindings and wildcard re-exports.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass

from stratum.graph.builder import RawRef
from stratum.models import Edge, EdgeKind, Symbol, SymbolKind

_SELF_RECEIVERS = frozenset({"self", "cls", "this"})
_SUPER_RECEIVERS = frozenset({"super()", "super"})
_CALLABLE_KINDS = frozenset({SymbolKind.FUNCTION, SymbolKind.CLASS})
_TYPE_KINDS = frozenset({SymbolKind.CLASS, SymbolKind.INTERFACE, SymbolKind.TYPE})
_SCOPE_KINDS = frozenset({SymbolKind.FUNCTION, SymbolKind.METHOD})
_MAX_REEXPORT_HOPS = 4


@dataclass(frozen=True)
class ImportRow:
    module: str
    local_name: str
    target: str
    is_module: bool


@dataclass(frozen=True)
class Resolution:
    symbol: Symbol
    confidence: float
    rule: str


class Resolver:
    """Resolves raw references against a repository-wide symbol table."""

    def __init__(self, symbols: Iterable[Symbol], imports: Iterable[ImportRow]):
        self.by_id: dict[str, Symbol] = {}
        self.by_qname: dict[str, list[Symbol]] = defaultdict(list)
        self.by_name: dict[str, list[Symbol]] = defaultdict(list)
        self.children: dict[str, dict[str, list[Symbol]]] = defaultdict(lambda: defaultdict(list))
        self.module_of_path: dict[str, Symbol] = {}
        for sym in symbols:
            self.by_id[sym.id] = sym
            self.by_qname[sym.qualified_name].append(sym)
            if sym.kind is SymbolKind.MODULE:
                self.module_of_path[sym.path] = sym
            else:
                self.by_name[sym.name].append(sym)
            if sym.parent_id:
                self.children[sym.parent_id][sym.name].append(sym)
        self.imports: dict[str, dict[str, ImportRow]] = defaultdict(dict)
        self.star_imports: dict[str, list[str]] = defaultdict(list)
        for row in imports:
            if row.local_name == "*":
                self.star_imports[row.module].append(row.target)
            else:
                self.imports[row.module].setdefault(row.local_name, row)
        self._bases_cache: dict[str, list[Symbol]] = {}
        self._inherits: dict[str, list[tuple[str, str | None]]] = defaultdict(list)

    def register_bases(self, refs: Iterable[RawRef]) -> None:
        for ref in refs:
            if ref.kind is EdgeKind.INHERITS:
                self._inherits[ref.src_id].append((ref.name, ref.receiver))

    def resolve_qualified(self, qname: str, hops: int = _MAX_REEXPORT_HOPS) -> Symbol | None:
        """Find the symbol a dotted name refers to, following re-exports."""
        found = self.by_qname.get(qname)
        if found:
            return found[0]
        if hops <= 0:
            return None
        parts = qname.split(".")
        for cut in range(len(parts) - 1, 0, -1):
            module_name = ".".join(parts[:cut])
            rest = parts[cut:]
            if module_name not in self.by_qname:
                continue
            binding = self.imports.get(module_name, {}).get(rest[0])
            if binding is not None:
                target = ".".join([binding.target, *rest[1:]])
                if target != qname:
                    hit = self.resolve_qualified(target, hops - 1)
                    if hit is not None:
                        return hit
            for star in self.star_imports.get(module_name, []):
                hit = self.resolve_qualified(".".join([star, *rest]), hops - 1)
                if hit is not None:
                    return hit
            return None
        return None

    def _scope_chain(self, symbol: Symbol) -> list[Symbol]:
        chain = [symbol]
        current = symbol
        while current.parent_id and current.parent_id in self.by_id:
            current = self.by_id[current.parent_id]
            chain.append(current)
        return chain

    def _module_for(self, symbol: Symbol) -> Symbol | None:
        return self.module_of_path.get(symbol.path)

    def _unique(self, name: str, kinds: frozenset[SymbolKind]) -> Symbol | None:
        candidates = [s for s in self.by_name.get(name, []) if s.kind in kinds]
        return candidates[0] if len(candidates) == 1 else None

    def _via_import(self, module: Symbol, name: str) -> Symbol | None:
        binding = self.imports.get(module.qualified_name, {}).get(name)
        if binding is None:
            return None
        return self.resolve_qualified(binding.target)

    def bases_of(self, cls: Symbol) -> list[Symbol]:
        if cls.id in self._bases_cache:
            return self._bases_cache[cls.id]
        self._bases_cache[cls.id] = []
        resolved: list[Symbol] = []
        for name, receiver in self._inherits.get(cls.id, []):
            hit = self._resolve_name(cls, name, receiver, _TYPE_KINDS)
            if hit is not None and hit.symbol.kind in _TYPE_KINDS:
                resolved.append(hit.symbol)
        self._bases_cache[cls.id] = resolved
        return resolved

    def _method_in_hierarchy(self, cls: Symbol, name: str) -> Resolution | None:
        direct = self.children.get(cls.id, {}).get(name)
        if direct:
            return Resolution(direct[0], 0.9, "same_class")
        seen = {cls.id}
        frontier = self.bases_of(cls)
        while frontier:
            nxt: list[Symbol] = []
            for base in frontier:
                if base.id in seen:
                    continue
                seen.add(base.id)
                hit = self.children.get(base.id, {}).get(name)
                if hit:
                    return Resolution(hit[0], 0.8, "inherited")
                nxt.extend(self.bases_of(base))
            frontier = nxt
        return None

    def _resolve_name(
        self,
        src: Symbol,
        name: str,
        receiver: str | None,
        unique_kinds: frozenset[SymbolKind] = _CALLABLE_KINDS,
    ) -> Resolution | None:
        chain = self._scope_chain(src)
        module = self._module_for(src)

        if receiver is None:
            for scope in chain:
                if scope.kind in _SCOPE_KINDS:
                    hit = self.children.get(scope.id, {}).get(name)
                    if hit:
                        return Resolution(hit[0], 0.95, "scope")
            if module is not None:
                imported = self._via_import(module, name)
                if imported is not None:
                    return Resolution(imported, 0.9, "import")
                local = self.children.get(module.id, {}).get(name)
                if local:
                    return Resolution(local[0], 0.85, "module")
            unique = self._unique(name, unique_kinds)
            return Resolution(unique, 0.5, "global_unique") if unique else None

        if receiver in _SELF_RECEIVERS or receiver in _SUPER_RECEIVERS:
            cls = next((s for s in chain if s.kind is SymbolKind.CLASS), None)
            if cls is not None:
                if receiver in _SUPER_RECEIVERS:
                    for base in self.bases_of(cls):
                        inherited = self._method_in_hierarchy(base, name)
                        if inherited is not None:
                            return Resolution(inherited.symbol, 0.8, "inherited")
                else:
                    own = self._method_in_hierarchy(cls, name)
                    if own is not None:
                        return own
        elif module is not None:
            binding = self.imports.get(module.qualified_name, {}).get(receiver)
            if binding is not None:
                target = self.resolve_qualified(f"{binding.target}.{name}")
                if target is not None:
                    return Resolution(target, 0.9, "import")
            local_cls = self.children.get(module.id, {}).get(receiver)
            if local_cls:
                member = self.children.get(local_cls[0].id, {}).get(name)
                if member:
                    return Resolution(member[0], 0.85, "module")

        if unique_kinds is _CALLABLE_KINDS:
            methods = [s for s in self.by_name.get(name, []) if s.kind is SymbolKind.METHOD]
            if len(methods) == 1:
                return Resolution(methods[0], 0.35, "global_method")
        if receiver not in _SELF_RECEIVERS:
            unique = self._unique(name, unique_kinds)
            if unique is not None:
                return Resolution(unique, 0.35, "global_unique")
        return None

    def resolve(self, ref: RawRef) -> Edge:
        src = self.by_id.get(ref.src_id)
        result: Resolution | None = None
        dst_name = ref.name if ref.receiver is None else f"{ref.receiver}.{ref.name}"
        if src is not None:
            if ref.kind is EdgeKind.IMPORTS:
                dst_name = ref.name
                hit = self.resolve_qualified(ref.name)
                result = Resolution(hit, 1.0, "import") if hit is not None else None
            elif ref.kind is EdgeKind.INHERITS:
                result = self._resolve_name(src, ref.name, ref.receiver, _TYPE_KINDS)
            else:
                result = self._resolve_name(src, ref.name, ref.receiver)
        if result is not None and result.symbol.id == ref.src_id and ref.kind is EdgeKind.IMPORTS:
            result = None
        return Edge(
            src_id=ref.src_id,
            dst_id=result.symbol.id if result else None,
            dst_name=dst_name,
            kind=ref.kind,
            confidence=result.confidence if result else 0.0,
            path=ref.path,
            line=ref.line,
        )


def resolve_edges(
    symbols: Iterable[Symbol], refs: list[RawRef], imports: Iterable[ImportRow]
) -> list[Edge]:
    """Resolve every raw reference in a repository into an edge."""
    resolver = Resolver(symbols, imports)
    resolver.register_bases(refs)
    return [resolver.resolve(ref) for ref in refs]
