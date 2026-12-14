"""Shared helpers for the evaluation scripts."""

from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

EVAL_DIR = Path(__file__).parent
ROOT = EVAL_DIR.parent
DATASETS = EVAL_DIR / "datasets"
CACHE = ROOT / ".eval-cache"
BENCHMARK = DATASETS / "benchmark.jsonl"


@dataclass(frozen=True)
class RepoSpec:
    name: str
    url: str
    sha: str
    language: str
    include: list[str] = field(default_factory=list)

    @property
    def checkout(self) -> Path:
        return CACHE / "repos" / self.name


def load_repos() -> list[RepoSpec]:
    data = yaml.safe_load((DATASETS / "repos.yaml").read_text())
    return [RepoSpec(**r) for r in data["repos"]]


def ensure_checkout(spec: RepoSpec) -> Path:
    """Shallow-fetch the pinned commit; a no-op when the checkout is already there."""
    target = spec.checkout
    if (target / ".git").exists():
        head = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=target, capture_output=True, text=True, check=True
        ).stdout.strip()
        if head == spec.sha:
            return target
    target.mkdir(parents=True, exist_ok=True)
    git = ["git", "-C", str(target)]
    if not (target / ".git").exists():
        subprocess.run(["git", "init", "-q", str(target)], check=True)
        subprocess.run([*git, "remote", "add", "origin", spec.url], check=True)
    subprocess.run([*git, "fetch", "-q", "--depth", "1", "origin", spec.sha], check=True)
    subprocess.run([*git, "checkout", "-q", "--force", "FETCH_HEAD"], check=True)
    return target


def load_benchmark(path: Path = BENCHMARK) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
