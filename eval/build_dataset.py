"""Generate candidate benchmark questions from the pinned repositories.

Gold labels are derived independently of Stratum's resolver so the benchmark does not grade
the system against itself:

- Python repositories are analysed with the standard library ``ast`` module.
- TypeScript repositories use a syntax tree and exact name matching only: a call site
  counts as calling ``f`` when the callee name is ``f`` and ``f`` is unique in the
  repository. No import or scope resolution is involved.

Conceptual and usage questions are phrased from docstrings, which favours retrievers that
match docstring wording; ``docs/evaluation.md`` discusses this bias.

Every item is written with ``verified: false``. Metrics are reported on verified items
only once a reviewer has checked them (see ``docs/evaluation.md``).

Usage: ``python -m eval.build_dataset [--per-intent 10] [--seed 7]``
"""

from __future__ import annotations

import argparse
import ast
import json
import random
import re
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path

from eval.common import BENCHMARK, RepoSpec, ensure_checkout, load_repos
from stratum.ingest.languages import get_adapter
from stratum.ingest.source import iter_source_files

_RST_ROLE = re.compile(r":[a-z]+:`~?([^`]+)`")
_COMMON_METHOD_NAMES = frozenset(
    {
        "get",
        "set",
        "read",
        "write",
        "close",
        "open",
        "send",
        "run",
        "call",
        "update",
        "copy",
        "items",
        "keys",
        "values",
        "append",
        "pop",
        "format",
        "parse",
        "load",
        "dump",
        "build",
        "make",
        "start",
        "stop",
        "next",
        "iter",
        "clear",
        "reset",
        "init",
        "main",
        "handle",
        "process",
        "apply",
        "emit",
        "on",
        "off",
        "add",
        "remove",
        "delete",
        "merge",
        "flush",
        "extend",
        "insert",
        "join",
        "split",
    }
)
_THIRD_PERSON = {
    "returns": "return",
    "sends": "send",
    "creates": "create",
    "builds": "build",
    "gets": "get",
    "sets": "set",
    "parses": "parse",
    "handles": "handle",
    "reads": "read",
    "writes": "write",
    "closes": "close",
    "opens": "open",
    "checks": "check",
    "converts": "convert",
    "decodes": "decode",
    "encodes": "encode",
    "loads": "load",
    "formats": "format",
    "generates": "generate",
    "makes": "make",
    "applies": "apply",
    "adds": "add",
    "removes": "remove",
    "updates": "update",
    "validates": "validate",
    "resolves": "resolve",
    "raises": "raise",
    "yields": "yield",
    "iterates": "iterate",
    "prompts": "prompt",
    "invokes": "invoke",
    "registers": "register",
    "runs": "run",
    "executes": "execute",
    "wraps": "wrap",
    "merges": "merge",
    "normalizes": "normalize",
    "determines": "determine",
    "calculates": "calculate",
    "computes": "compute",
    "extracts": "extract",
    "attaches": "attach",
    "constructs": "construct",
    "retrieves": "retrieve",
    "prints": "print",
    "echoes": "echo",
    "shows": "show",
    "starts": "start",
    "stops": "stop",
    "fetches": "fetch",
    "streams": "stream",
    "processes": "process",
    "detects": "detect",
    "finds": "find",
    "emits": "emit",
    "marks": "mark",
    "splits": "split",
    "joins": "join",
    "maps": "map",
}
_BASE_VERBS = frozenset(_THIRD_PERSON.values()) | {
    "send",
    "close",
    "read",
    "build",
    "create",
    "return",
    "get",
    "set",
    "make",
    "load",
    "invoke",
    "handle",
    "parse",
    "render",
    "wrap",
    "check",
    "open",
    "test",
    "convert",
    "ensure",
    "prepare",
    "pass",
    "copy",
    "decode",
    "encode",
    "obtain",
    "lookup",
    "look",
}


@dataclass
class Definition:
    qname: str
    name: str
    kind: str
    path: str
    docstring: str
    parent_kind: str | None
    bases: list[str] = field(default_factory=list)


@dataclass
class RepoFacts:
    defs: list[Definition] = field(default_factory=list)
    calls: list[tuple[str, str]] = field(default_factory=list)  # (caller qname, callee name)

    def by_name(self) -> dict[str, list[Definition]]:
        out: dict[str, list[Definition]] = defaultdict(list)
        for d in self.defs:
            out[d.name].append(d)
        return out


class _PyCollector(ast.NodeVisitor):
    def __init__(self, module: str, path: str, facts: RepoFacts):
        self.stack: list[tuple[str, str]] = [(module, "module")]
        self.path = path
        self.facts = facts

    def _define(self, node: ast.AST, name: str, kind: str, bases: list[str]) -> None:
        parent_qname, parent_kind = self.stack[-1]
        if kind == "function" and parent_kind == "class":
            kind = "method"
        qname = f"{parent_qname}.{name}" if parent_qname else name
        doc = ast.get_docstring(node) or ""  # type: ignore[arg-type]
        self.facts.defs.append(Definition(qname, name, kind, self.path, doc, parent_kind, bases))
        self.stack.append((qname, kind))
        self.generic_visit(node)
        self.stack.pop()

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
        self._define(node, node.name, "function", [])

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> None:
        self._define(node, node.name, "function", [])

    def visit_ClassDef(self, node: ast.ClassDef) -> None:
        bases = [ast.unparse(b).split(".")[-1] for b in node.bases]
        self._define(node, node.name, "class", bases)

    def visit_Call(self, node: ast.Call) -> None:
        func = node.func
        name = (
            func.id
            if isinstance(func, ast.Name)
            else (func.attr if isinstance(func, ast.Attribute) else None)
        )
        scope, kind = self.stack[-1]
        if name and kind in ("function", "method"):
            self.facts.calls.append((scope, name))
        self.generic_visit(node)


def _python_facts(root: Path, files: Iterable[str]) -> RepoFacts:
    facts = RepoFacts()
    adapter = get_adapter("python")
    for rel in files:
        tree = ast.parse((root / rel).read_text(encoding="utf-8"))
        _PyCollector(adapter.module_name(rel), rel, facts).visit(tree)
    return facts


def _typescript_facts(root: Path, files: Iterable[str]) -> RepoFacts:
    facts = RepoFacts()
    adapter = get_adapter("typescript")
    for rel in files:
        parsed = adapter.parse((root / rel).read_bytes(), rel)
        for sym in parsed.symbols:
            parent = parsed.symbols[sym.parent].kind.value if sym.parent is not None else "module"
            facts.defs.append(
                Definition(
                    sym.qualified_name,
                    sym.name,
                    sym.kind.value,
                    rel,
                    sym.docstring,
                    parent,
                    sym.bases,
                )
            )
        for call in parsed.calls:
            if call.scope is not None and call.kind.value == "CALLS":
                facts.calls.append((parsed.symbols[call.scope].qualified_name, call.name))
    return facts


def _summary(doc: str) -> str:
    first = doc.strip().split("\n\n", 1)[0]
    first = _RST_ROLE.sub(r"\1", " ".join(first.split()))
    first = first.replace("`", "").replace("*", "")
    sentence = re.split(r"(?<=[.!?])\s", first, maxsplit=1)[0]
    return sentence.rstrip(".:")


def _verb_phrase(summary: str) -> str | None:
    words = summary.split()
    if not 4 <= len(words) <= 20:
        return None
    head = words[0].lower()
    head = _THIRD_PERSON.get(head, head)
    if head not in _BASE_VERBS:
        return None
    phrase = " ".join([head, *words[1:]])
    if re.search(r"[(){}\[\]=<>]", phrase) or re.search(r"\bthis to\b", phrase):
        return None
    return phrase


def _noun_phrase(summary: str) -> str | None:
    words = summary.split()
    if not 5 <= len(words) <= 20 or words[0].lower() not in ("a", "an", "the"):
        return None
    phrase = " ".join([words[0].lower(), *words[1:]])
    return phrase if not re.search(r"[(){}\[\]=<>]", phrase) else None


def _identifier_like(name: str) -> bool:
    """Names a user would type as code rather than as an English word."""
    return bool(re.search(r"[A-Z_]", name[1:])) or name[0].isupper()


def _public(d: Definition) -> bool:
    return not any(part.startswith("_") for part in d.qname.split(".")[-2:])


_LOOKUP_TEMPLATES = [
    "Where is `{name}` defined?",
    "Find the definition of {name}.",
    "Where is the {kind} {name} implemented?",
    "Which file contains `{short}`?",
    "Show me the source of {name}.",
]
_CALLER_TEMPLATES = [
    "What calls `{name}`?",
    "Which functions call {name}?",
    "Where is `{name}` called from?",
    "What breaks if I change the signature of {name}?",
    "Who uses `{name}`?",
]
_SUBCLASS_TEMPLATES = ["Which classes inherit from `{name}`?", "What are the subclasses of {name}?"]
_USAGE_TEMPLATES = ["How do I {phrase}?", "How can I {phrase}?"]
_CONCEPT_TEMPLATES = [
    "How does {repo} {phrase}?",
    "Explain the mechanism {repo} uses to {phrase}.",
]
_NOUN_CONCEPT_TEMPLATES = [
    "What in {repo} represents {phrase}?",
    "Which part of {repo} models {phrase}?",
]


def generate(spec: RepoSpec, per_intent: int, rng: random.Random) -> list[dict[str, object]]:
    root = ensure_checkout(spec)
    files = [
        f.path
        for f in iter_source_files(root, spec.include, [], 1_000_000, [])
        if f.language == spec.language
    ]
    facts = (
        _python_facts(root, files) if spec.language == "python" else _typescript_facts(root, files)
    )
    names = facts.by_name()
    unique = {n: ds[0] for n, ds in names.items() if len(ds) == 1}
    qnames = {d.qname: d for d in facts.defs}
    items: list[dict[str, object]] = []

    asked: set[str] = set()
    counts: Counter[str] = Counter()

    def add(
        intent: str, question: str, gold: list[Definition], source: str, **extra: object
    ) -> bool:
        if question in asked:
            return False
        asked.add(question)
        counts[intent] += 1
        items.append(
            {
                "id": f"{spec.name}-{intent.lower()}-{counts[intent] + 1:02d}",
                "repo": spec.name,
                "question": question,
                "intent": intent,
                "gold_symbols": sorted({g.qname for g in gold}),
                "gold_files": sorted({g.path for g in gold}),
                "source": source,
                "verified": False,
                "reference_answer": None,
                **extra,
            }
        )
        return True

    lookup_pool = [
        d
        for n, d in unique.items()
        if len(n) >= 4
        and not n.startswith(("__", "#"))
        and d.kind != "module"
        and _identifier_like(n)
    ]
    for i, d in enumerate(rng.sample(lookup_pool, min(per_intent, len(lookup_pool)))):
        short = ".".join(d.qname.split(".")[-2:]) if d.kind == "method" else d.name
        template = _LOOKUP_TEMPLATES[i % len(_LOOKUP_TEMPLATES)]
        add(
            "SYMBOL_LOOKUP",
            template.format(name=d.name, kind=d.kind, short=short),
            [d],
            "symbol-table",
        )

    callers: dict[str, set[str]] = defaultdict(set)
    callees: dict[str, set[str]] = defaultdict(set)
    for caller, callee in facts.calls:
        if callee in unique and caller in qnames and unique[callee].qname != caller:
            callers[callee].add(caller)
            callees[caller].add(callee)

    caller_pool = sorted(
        n
        for n, cs in callers.items()
        if 1 <= len(cs) <= 5
        and len(n) >= 5
        and n.lower() not in _COMMON_METHOD_NAMES
        and not n.startswith(("__", "#"))
    )
    subclass_map: dict[str, list[Definition]] = defaultdict(list)
    for d in facts.defs:
        for base in d.bases:
            if base in unique and unique[base].kind in ("class", "interface"):
                subclass_map[base].append(d)
    subclass_pool = sorted(b for b, subs in subclass_map.items() if 1 <= len(subs) <= 8)
    callee_pool = sorted(
        q
        for q, cs in callees.items()
        if 2 <= len(cs) <= 6 and not q.split(".")[-1].startswith(("__", "#"))
    )

    n_sub = min(2, len(subclass_pool))
    n_callee = min(2, len(callee_pool))
    n_callers = per_intent - n_sub - n_callee
    for i, name in enumerate(rng.sample(caller_pool, min(n_callers, len(caller_pool)))):
        gold = [qnames[q] for q in sorted(callers[name])]
        add(
            "RELATIONAL",
            _CALLER_TEMPLATES[i % len(_CALLER_TEMPLATES)].format(name=name),
            gold,
            f"{spec.language}-calls",
            relation="callers",
        )
    for i, base in enumerate(rng.sample(subclass_pool, n_sub)):
        template = _SUBCLASS_TEMPLATES[i % 2]
        add(
            "RELATIONAL",
            template.format(name=base),
            subclass_map[base],
            f"{spec.language}-bases",
            relation="subclasses",
        )
    for i, caller in enumerate(rng.sample(callee_pool, n_callee)):
        name = caller.split(".")[-1]
        template = ["What does `{name}` call?", "Which functions does {name} depend on?"][i % 2]
        gold = [unique[c] for c in sorted(callees[caller])]
        add(
            "RELATIONAL",
            template.format(name=name),
            gold,
            f"{spec.language}-calls",
            relation="callees",
        )

    phrased = [
        (d, phrase)
        for d in facts.defs
        if d.docstring
        and d.kind in ("function", "method")
        and (phrase := _verb_phrase(_summary(d.docstring)))
    ]
    rng.shuffle(phrased)
    seen: set[str] = set()
    usage = [(d, p) for d, p in phrased if _public(d)]
    concept = [(d, p) for d, p in phrased if not _public(d)] + usage
    count = 0
    for d, phrase in usage:
        if count >= per_intent:
            break
        if add("USAGE", _USAGE_TEMPLATES[count % 2].format(phrase=phrase), [d], "docstring"):
            seen.add(d.qname)
            count += 1
    count = 0
    for d, phrase in concept:
        if count >= per_intent or d.qname in seen:
            continue
        question = _CONCEPT_TEMPLATES[count % 2].format(repo=spec.name, phrase=phrase)
        if add("CONCEPTUAL", question, [d], "docstring"):
            seen.add(d.qname)
            count += 1
    # Repositories whose docstrings describe types rather than actions still get conceptual
    # questions, phrased from class and type documentation.
    nouns = [
        (d, phrase)
        for d in facts.defs
        if d.docstring
        and d.kind in ("class", "interface", "type")
        and d.qname not in seen
        and (phrase := _noun_phrase(_summary(d.docstring)))
    ]
    rng.shuffle(nouns)
    for d, phrase in nouns[: max(0, per_intent - count)]:
        template = _NOUN_CONCEPT_TEMPLATES[count % 2]
        if add("CONCEPTUAL", template.format(repo=spec.name, phrase=phrase), [d], "docstring"):
            count += 1
    return items


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--per-intent", type=int, default=10)
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--output", type=Path, default=BENCHMARK)
    args = parser.parse_args()
    rng = random.Random(args.seed)
    items: list[dict[str, object]] = []
    for spec in load_repos():
        items.extend(generate(spec, args.per_intent, rng))
    args.output.write_text("".join(json.dumps(i, ensure_ascii=False) + "\n" for i in items))
    counts = Counter((i["repo"], i["intent"]) for i in items)
    for (repo, intent), n in sorted(counts.items()):
        print(f"{repo:8} {intent:14} {n}")
    print(f"wrote {len(items)} candidate items to {args.output} (all unverified)")


if __name__ == "__main__":
    main()
