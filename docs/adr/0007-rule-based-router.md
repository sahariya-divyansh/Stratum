# 0007. Rule-based router first

- Status: accepted
- Date: 2026-12-14

## Context and problem statement

Different questions need different retrieval: "where is X defined" is a symbol-table
lookup, "what calls X" is a graph traversal, "how does retry work" is semantic search.
Something has to classify the question before retrieval starts, on every query.

## Considered options

1. No routing: hybrid search for every question.
2. An LLM classifier.
3. Regular-expression rules over the question, with identifier extraction, plus an
   optional LLM classifier behind a setting.

## Decision outcome

Option 3, with rules as the default (`router.mode = "rules"`). Developer questions about
code are phrased in a small number of recognizable ways, and the costly mistakes (sending
"what calls X" to semantic search) are exactly the ones rules catch reliably. Rules add
no latency or cost, are deterministic, and their failures are debuggable. `router.mode =
"llm"` asks the configured LLM for a JSON label and falls back to the rules on any error;
`"off"` gives option 1.

### Consequences

- Good: routing gives the largest gain on relational questions in the ablation, where
  search alone rarely ranks the callers first (configuration F in [results](../results.md)).
- Bad: rules miss paraphrases they were not written for. The benchmark's router accuracy
  is an upper bound because its questions come from templates with similar phrasings;
  real questions will route worse. A set of hand-written questions is the next step for
  measuring this honestly.
- Bad: rules need maintenance as phrasings are discovered; patterns live in one module
  with tests (`tests/unit/test_router.py`).
