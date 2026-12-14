# 0002. SQLite for the code graph

- Status: accepted
- Date: 2026-12-14

## Context and problem statement

Stratum stores symbols, references, resolved edges and chunk metadata, and needs
neighborhood queries (callers, callees, subclasses, importers) up to a few hops. The data
for one repository is in the tens of thousands of rows. The tool should run locally with no
services, and in a container with one volume.

## Considered options

1. A graph database (Neo4j, Memgraph).
2. An in-process graph library (NetworkX) pickled to disk.
3. SQLite tables for nodes and edges, with indexes on edge endpoints and BFS in Python.

## Decision outcome

Option 3. Traversals are shallow (depth 1 or 2) and start from one symbol, so a BFS issuing
one indexed query per level is fast enough: the graph stage is well under a millisecond at
the median in the latency table in [results](../results.md). SQLite also holds chunk text
and file hashes, which gives incremental indexing transactional per-file replacement for
free.

### Consequences

- Good: zero operational cost; one file per data directory; standard library driver.
- Good: the schema is plain SQL, documented in [architecture.md](../architecture.md), and
  easy to inspect with any SQLite client.
- Bad: deep or whole-graph analytics (centrality, community detection) would need loading
  the graph into memory; not needed today.
- Bad: one writer at a time. Indexing and serving the same data directory concurrently is
  safe for reads, but two indexers would serialize.
