"""Execute a bounded judgment against a host-authorized decision binding."""

import math
import time
import uuid
from typing import Any

from .._js.time import iso_from_ms
from ..core.errors import RunSuspendedError
from ..core.runtime import StepExecutionContext, StepPreflightContext
from ..core.state import get_variable_at_path, has_variable_at_path

__all__ = ["DecisionStepExecutor", "validate_decision_answer"]


def validate_decision_answer(question: dict, answer: dict) -> None:
    def probability(value):
        return type(value) in (float, int) and 0 <= value <= 1

    kind = question["type"]
    if answer.get("type") != kind:
        raise ValueError("Unexpected decision answer type.")
    if kind == "boolean":
        if not probability(answer.get("probabilityTrue")):
            raise ValueError("Invalid boolean probability.")
        return
    keys = set(question["criteria"]) if kind == "choice" else {str(i) for i in range(len(question["criteria"]))}
    values = answer.get("probabilities")
    if not isinstance(values, dict) or keys != values.keys() or not all(map(probability, values.values())):
        raise ValueError("Invalid decision distribution.")
    if abs(sum(values.values()) - 1) > 0.005 * len(keys) + 1e-8:
        raise ValueError("Decision probabilities do not sum to one.")
    if kind == "choice" and values.get(answer.get("choice")) != max(values.values()):
        raise ValueError("Invalid selected choice.")
    if kind == "score":
        score = answer.get("score")
        expected = sum(int(k) * v for k, v in values.items())
        tolerance = 0.005 * (1 + len(keys) * (len(keys) - 1) / 2) + 1e-8
        if (
            not isinstance(score, (float, int))
            or isinstance(score, bool)
            or not math.isfinite(score)
            or not 0 <= score <= len(keys) - 1
            or abs(score - expected) > tolerance
        ):
            raise ValueError("Invalid rubric score.")


class DecisionStepExecutor:
    type = "decision"

    def preflight(self, step: dict, context: StepPreflightContext) -> list[str]:
        ref = step["decisionModel"]["ref"]
        return (
            []
            if context.decisions and context.decisions.has(ref)
            else [f'Unknown decision model binding "{ref}" for step {step["id"]}.']
        )

    async def execute(self, context: StepExecutionContext) -> dict[str, Any]:
        step = context.step
        ref = step["decisionModel"]["ref"]
        if not context.decisions or not context.decisions.has(ref):
            raise ValueError(f'Unknown decision model binding "{ref}".')
        source = step["input"]
        if "fromVariable" in source:
            if not has_variable_at_path(context.variables, source["fromVariable"]):
                raise ValueError("Decision input variable is missing.")
            evidence = get_variable_at_path(context.variables, source["fromVariable"])
        else:
            evidence = source["literal"]
        budget = context.token_budget
        if budget and budget.consumed_tokens >= budget.max_total_tokens:
            raise RunSuspendedError("token-budget", {"stepId": step["id"], **budget.snapshot()})
        await context.emit("model.started", {"purpose": "decision", "model": "ref/" + ref})
        started = time.monotonic()
        result = await context.decisions.decide(
            ref=ref, input=evidence, question=step["question"], signal=context.signal
        )
        usage = result.get("usage") or {}
        if budget:
            budget.consume(usage)
        validate_decision_answer(step["question"], result["answer"])
        await context.emit(
            "model.completed", {"purpose": "decision", "provider": result["provider"], "model": result["model"]}
        )
        if usage:
            await context.emit("model.usage", {"purpose": "decision", "usage": usage})
        metadata = {
            "ref": ref,
            "provider": result["provider"],
            "model": result["model"],
            "durationMs": round((time.monotonic() - started) * 1000),
        }
        if "providerConfidence" in result:
            metadata["providerConfidence"] = result["providerConfidence"]
        if result.get("requestId"):
            metadata["requestId"] = result["requestId"]
        receipt = {
            "type": "decision",
            "id": str(uuid.uuid4()),
            "content": [],
            "createdAt": iso_from_ms(time.time() * 1000),
            "metadata": metadata,
        }
        if usage:
            receipt["usage"] = usage
        return {
            "output": result["answer"],
            **(
                {"statePatch": {"set": {step["outputVariable"]: result["answer"]}}}
                if step.get("outputVariable")
                else {}
            ),
            "metadata": metadata,
            "transcript": [receipt],
        }
