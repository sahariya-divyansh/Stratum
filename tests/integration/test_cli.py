from pathlib import Path

import pytest
from typer.testing import CliRunner

from stratum.cli.main import app

runner = CliRunner()


@pytest.fixture
def env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setenv("STRATUM_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("STRATUM_EMBEDDER__PROVIDER", "hashing")
    monkeypatch.setenv("STRATUM_LLM__PROVIDER", "fake")
    monkeypatch.setenv("COLUMNS", "200")
    return tmp_path


def test_cli_end_to_end(env: Path, sample_repo: Path) -> None:
    result = runner.invoke(app, ["index", str(sample_repo), "--name", "sample"])
    assert result.exit_code == 0, result.output
    assert "Indexed sample" in result.output

    result = runner.invoke(app, ["symbols", "Cart"])
    assert result.exit_code == 0 and "shop.cart.Cart" in result.output

    result = runner.invoke(app, ["callers", "apply_tax"])
    assert result.exit_code == 0 and "shop.cart.Cart.total" in result.output

    result = runner.invoke(app, ["callees", "checkout"])
    assert "shop.pricing.format_price" in result.output

    result = runner.invoke(app, ["ask", "What calls apply_tax?", "--retrieve-only"])
    assert result.exit_code == 0 and "RELATIONAL" in result.output

    result = runner.invoke(app, ["ask", "Where is Cart defined?", "--json"])
    assert result.exit_code == 0 and '"citation_validity": 1.0' in result.output

    result = runner.invoke(app, ["stats"])
    assert result.exit_code == 0 and "sample" in result.output


def test_cli_errors_cleanly_without_index(env: Path) -> None:
    result = runner.invoke(app, ["symbols", "x"])
    assert result.exit_code == 1
    assert "no repositories indexed" in result.output
