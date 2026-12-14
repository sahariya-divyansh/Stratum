import subprocess
from pathlib import Path

from stratum.ingest.source import changed_paths_between, head_commit, resolve_source
from stratum.services import Services


def _git(cwd: Path, *args: str) -> str:
    return subprocess.run(
        ["git", *args],
        cwd=cwd,
        check=True,
        capture_output=True,
        text=True,
        env={
            "GIT_AUTHOR_NAME": "t",
            "GIT_AUTHOR_EMAIL": "t@example.com",
            "GIT_COMMITTER_NAME": "t",
            "GIT_COMMITTER_EMAIL": "t@example.com",
            "HOME": str(cwd),
            "PATH": "/usr/bin:/bin:/usr/local/bin",
        },
    ).stdout.strip()


def _repo(sample_repo: Path) -> Path:
    _git(sample_repo, "init", "--quiet", "--initial-branch=main")
    _git(sample_repo, "add", ".")
    _git(sample_repo, "commit", "--quiet", "-m", "initial")
    return sample_repo


def test_clone_records_commit_and_diff(sample_repo: Path, tmp_path: Path) -> None:
    repo = _repo(sample_repo)
    first = head_commit(repo)
    (repo / "shop" / "pricing.py").write_text("TAX_RATE = 0.1\n")
    _git(repo, "commit", "--quiet", "-am", "change")
    second = head_commit(repo)
    assert first and second and first != second
    assert changed_paths_between(repo, first, second) == {"shop/pricing.py"}
    assert changed_paths_between(repo, "0" * 40, second) is None

    info = resolve_source(f"file://{repo}", tmp_path / "cache")
    assert info.commit_sha == second
    assert (info.root / "shop" / "cart.py").exists()
    again = resolve_source(f"file://{repo}", tmp_path / "cache", ref="main")
    assert again.root == info.root


def test_index_from_git_url_and_update(services: Services, sample_repo: Path) -> None:
    repo = _repo(sample_repo)
    report = services.indexer.index(f"file://{repo}", name="remote")
    assert report.commit_sha == head_commit(repo)
    (repo / "shop" / "pricing.py").write_text("TAX_RATE = 0.1\n")
    _git(repo, "commit", "--quiet", "-am", "change")
    update = services.indexer.index(f"file://{repo}", name="remote", update=True)
    assert update.files_changed == 1
    assert services.store.get_repo("remote").commit_sha == head_commit(repo)  # type: ignore[union-attr]
