# 0004. Heuristic name resolution instead of a language server

- Status: accepted
- Date: 2026-12-14

## Context and problem statement

Relational questions ("what calls X") need call edges bound to definitions. Syntax alone
gives a call site's name and receiver, not its target. Exact answers need type information.

## Considered options

1. Run a language server (pyright, tsserver) per language and query references.
2. Use a static-analysis index format (SCIP, LSIF) produced by per-language indexers.
3. Resolve names with ranked heuristics over the repository's symbol table and imports, and
   record a confidence per edge.

## Decision outcome

Option 3. Language servers need the project's dependencies installed and a working build
environment, take seconds to minutes per repository, and differ in setup per language;
that conflicts with indexing an arbitrary repository from a URL. The resolver applies, in
order: enclosing scope (0.95), same class through `self`/`this` (0.9), explicit import
(0.9), inherited from a resolved base (0.8), same module (0.85), unique global function or
class (0.5), unique global method by name (0.35). Re-exports are followed up to four hops.
Anything ambiguous stays unresolved rather than guessed.

### Consequences

- Good: works on any checkout without installing it; adding a language means writing an
  adapter, not integrating a server.
- Good: confidences let traversal and expansion prefer strong edges (expansion ignores
  edges below 0.5).
- Bad: calls through variables of inferred type (`client = Client(); client.send()`) and
  dynamic dispatch resolve only when the method name is unique. The resolved share of call
  sites is reported per repository in [results](../results.md); unresolved calls include
  standard-library and third-party calls, which are out of scope by design.
- Option 2 remains attractive for repositories that already publish SCIP indexes; edges
  from it could be loaded into the same `edges` table with confidence 1.0.
