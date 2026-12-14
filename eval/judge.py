"""LLM-as-judge scoring for generated answers, with a human calibration check.

The judge rates each answer from 1 to 5 on two axes:

- correctness: does the answer address the question and agree with the gold location
  (and the reference answer, when one exists)?
- groundedness: is every claim supported by the cited excerpts?

Judge scores are only trusted after comparing them with human ratings on a calibration
subset. ``eval/datasets/judge_calibration.jsonl`` holds those ratings, one object per line::

    {"id": "httpx-usage-03", "human_correctness": 4, "human_groundedness": 5}

``python -m eval.judge --calibrate eval/results/answers.jsonl`` reports exact agreement,
agreement within one point, and Cohen's kappa for each axis.
"""

from __future__ import annotations

import argparse
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from eval.common import DATASETS
from eval.metrics import cohen_kappa, mean
from stratum.generation.llm import LLMClient
from stratum.generation.prompts import PromptTemplate

CALIBRATION = DATASETS / "judge_calibration.jsonl"

JUDGE_V1 = PromptTemplate(
    name="judge",
    version="1",
    system=(
        "You grade answers to questions about a codebase. You see the question, where the "
        "relevant code actually lives, an optional reference answer, the numbered code "
        "excerpts the answer was allowed to use, and the answer itself.\n\n"
        "Score two things from 1 (worst) to 5 (best):\n"
        "- correctness: 5 = fully answers the question and points at the right code; "
        "3 = partly right or incomplete; 1 = wrong, off-topic, or says the answer is not "
        "found when the excerpts contain it.\n"
        "- groundedness: 5 = every claim is supported by the excerpts it cites; 3 = some "
        "claims are unsupported or cite the wrong excerpt; 1 = mostly unsupported.\n\n"
        'Reply with one JSON object and nothing else: {"correctness": int, '
        '"groundedness": int, "rationale": "one sentence"}.'
    ),
    user=(
        "Question: {question}\n\nRelevant code: {gold}\n\nReference answer: {reference}\n\n"
        "Excerpts:\n{context}\n\nAnswer:\n{answer}"
    ),
)


@dataclass(frozen=True)
class Verdict:
    correctness: int
    groundedness: int
    rationale: str


def parse_verdict(text: str) -> Verdict:
    match = re.search(r"\{.*\}", text, re.S)
    if match is None:
        raise ValueError(f"judge reply has no JSON object: {text[:200]!r}")
    data = json.loads(match.group(0))

    def score(key: str) -> int:
        value = int(data[key])
        if not 1 <= value <= 5:
            raise ValueError(f"{key} out of range: {value}")
        return value

    return Verdict(score("correctness"), score("groundedness"), str(data.get("rationale", "")))


async def judge_answer(
    llm: LLMClient,
    question: str,
    gold: list[str],
    reference: str | None,
    context: str,
    answer: str,
) -> Verdict:
    text, _ = await llm.complete(
        JUDGE_V1.system,
        JUDGE_V1.render_user(
            question=question,
            gold=", ".join(gold) or "(none)",
            reference=reference or "(none)",
            context=context,
            answer=answer,
        ),
    )
    return parse_verdict(text)


def calibrate(answers: Path, ratings: Path = CALIBRATION) -> dict[str, Any]:
    """Compare judge scores in ``answers`` with human ratings."""
    human = {
        r["id"]: r
        for r in (json.loads(line) for line in ratings.read_text().splitlines() if line.strip())
    }
    judged = {
        a["id"]: a
        for a in (json.loads(line) for line in answers.read_text().splitlines() if line.strip())
        if a.get("judge")
    }
    shared = sorted(set(human) & set(judged))
    if not shared:
        return {"items": 0}
    out: dict[str, Any] = {"items": len(shared)}
    for axis in ("correctness", "groundedness"):
        h = [int(human[i][f"human_{axis}"]) for i in shared]
        j = [int(judged[i]["judge"][axis]) for i in shared]
        out[axis] = {
            "exact": mean(1.0 if a == b else 0.0 for a, b in zip(h, j, strict=True)),
            "within_1": mean(1.0 if abs(a - b) <= 1 else 0.0 for a, b in zip(h, j, strict=True)),
            "kappa": cohen_kappa(h, j),
        }
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Judge calibration against human ratings.")
    parser.add_argument("--calibrate", type=Path, required=True, help="answers.jsonl from a run")
    parser.add_argument("--ratings", type=Path, default=CALIBRATION)
    args = parser.parse_args()
    print(json.dumps(calibrate(args.calibrate, args.ratings), indent=2))


if __name__ == "__main__":
    main()
