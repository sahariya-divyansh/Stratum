import json
from pathlib import Path

from fastapi.testclient import TestClient

from stratum.api.app import create_app
from stratum.services import Services


def _client(services: Services) -> TestClient:
    return TestClient(create_app(services))


def test_health_and_repo_lifecycle(services: Services, sample_repo: Path) -> None:
    with _client(services) as client:
        assert client.get("/health").json()["repos"] == 0
        created = client.post("/repos", json={"source": str(sample_repo), "name": "sample"})
        assert created.status_code == 201
        assert created.json()["repo_id"] == "sample"
        assert [r["id"] for r in client.get("/repos").json()] == ["sample"]
        (sample_repo / "shop" / "extra.py").write_text("def extra():\n    return 1\n")
        reindexed = client.post("/repos/sample/reindex")
        assert reindexed.status_code == 200
        assert reindexed.json()["files_changed"] == 1


def test_ask_json(indexed: Services) -> None:
    with _client(indexed) as client:
        resp = client.post("/ask", json={"question": "What calls apply_tax?"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["plan"]["intent"] == "RELATIONAL"
    assert body["citations"][0]["path"] == "shop/cart.py"
    assert body["retrieved"][0]["chunk"]["embedding_text"] == ""


def test_ask_sse_stream(indexed: Services) -> None:
    with (
        _client(indexed) as client,
        client.stream(
            "POST", "/ask", json={"question": "Where is Cart defined?", "stream": True}
        ) as resp,
    ):
        assert resp.headers["content-type"].startswith("text/event-stream")
        raw = "".join(resp.iter_text())
    events = [
        (block.split("\n")[0].removeprefix("event: "), json.loads(block.split("\n")[1][6:]))
        for block in raw.strip().split("\n\n")
    ]
    names = [name for name, _ in events]
    assert names[0] == "retrieval" and names[-1] == "answer" and "token" in names
    assert events[-1][1]["citation_validity"] == 1.0


def test_symbols_and_graph(indexed: Services) -> None:
    with _client(indexed) as client:
        symbols = client.get("/symbols", params={"q": "apply_tax"}).json()
        assert symbols[0]["qualified_name"] == "shop.pricing.apply_tax"
        graph = client.get(f"/graph/{symbols[0]['id']}", params={"direction": "callers"}).json()
        assert [n["symbol"]["qualified_name"] for n in graph["nodes"]] == ["shop.cart.Cart.total"]


def test_errors_use_problem_details(indexed: Services) -> None:
    with _client(indexed) as client:
        missing = client.post("/ask", json={"question": "x", "repo": "nope"})
        assert missing.status_code == 404
        assert missing.headers["content-type"] == "application/problem+json"
        assert missing.json()["title"] == "Not Found"
        invalid = client.post("/ask", json={"question": ""})
        assert invalid.status_code == 422
        assert invalid.json()["title"] == "Invalid request"
        assert client.get("/graph/unknown").status_code == 404
        bad_source = client.post("/repos", json={"source": "/definitely/not/here"})
        assert bad_source.status_code == 400


def test_openapi_schema_lists_routes(services: Services) -> None:
    with _client(services) as client:
        paths = client.get("/openapi.json").json()["paths"]
    assert {
        "/ask",
        "/repos",
        "/repos/{repo_id}/reindex",
        "/symbols",
        "/graph/{symbol_id}",
        "/health",
    } <= set(paths)
