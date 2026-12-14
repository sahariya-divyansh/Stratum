.PHONY: setup lint format typecheck test cov index-sample serve eval eval-report docker-up docker-down clean

UV ?= uv
SAMPLE := tests/fixtures/sample_repo

setup:
	$(UV) sync --all-groups --extra anthropic
	$(UV) run pre-commit install

lint:
	$(UV) run ruff check src tests eval
	$(UV) run ruff format --check src tests eval

format:
	$(UV) run ruff check --fix src tests eval
	$(UV) run ruff format src tests eval

typecheck:
	$(UV) run mypy

test:
	$(UV) run pytest

cov:
	$(UV) run pytest --cov=stratum --cov-report=term-missing

index-sample:
	$(UV) run stratum index $(SAMPLE) --name sample

serve:
	$(UV) run stratum serve

# Fixed seed and pinned repositories; writes eval/results/latest.json, docs/results.md and
# the charts in docs/assets/. Indexes are cached in .eval-cache/ between runs.
eval:
	$(UV) run --group eval python -m eval.harness --reindex
	$(UV) run --group eval python -m eval.report

eval-report:
	$(UV) run --group eval python -m eval.report

docker-up:
	docker compose up --build -d

docker-down:
	docker compose down

clean:
	rm -rf .pytest_cache .mypy_cache .ruff_cache .coverage htmlcov
