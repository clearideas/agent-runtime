"""Payload-free projections for execution inspection."""

import re
from typing import Any

JsonObject = dict[str, Any]
_FIELDS = [
    "requestId",
    "model",
    "provider",
    "purpose",
    "toolName",
    "outcome",
    "errorCode",
    "code",
    "feature",
    "strategy",
    "scope",
    "reason",
    "kind",
    "latencyMs",
    "durationMs",
    "attempt",
    "delayMs",
    "maxAttempts",
    "bytesBefore",
    "bytesAfter",
]
_TOKENS = ["inputTokens", "outputTokens", "cachedInputTokens", "cacheWriteTokens", "reasoningTokens", "totalTokens"]


def inspect_execution(run: JsonObject, events: list[JsonObject], checkpoint: JsonObject | None = None) -> JsonObject:
    checkpoint = checkpoint or {}
    ordered = sorted(
        (e for e in events if e.get("runId") == run["runId"]), key=lambda e: (e.get("attempt", 1), e["sequence"])
    )
    trajectory: list[JsonObject] = []
    measurements: list[JsonObject] = []
    seen: set[tuple[int, int]] = set()
    steps = requests = retries = tools = warnings = reductions = host = 0
    for event in ordered:
        kind, attempt, seq, data = event["type"], event.get("attempt", 1), event["sequence"], event.get("data") or {}
        if (
            (attempt, seq) in seen
            or not re.fullmatch(
                r"(?:run|step|loop|model|context|sub-run|approval|sandbox|code|workspace|webhook|artifact|checkpoint)\.[a-z.-]+|diagnostic",
                kind,
            )
            or kind.endswith(".delta")
        ):
            continue
        seen.add((attempt, seq))
        row = {"attempt": attempt, "sequence": seq, "timestamp": event["timestamp"], "type": kind}
        if path := event.get("stepPath") or event.get("stepId"):
            row["stepPath"] = path
        for field in _FIELDS:
            value = data.get(field)
            if type(value) in (int, float) or (
                isinstance(value, str) and re.fullmatch(r"[a-zA-Z0-9_./:@-]{1,160}", value)
            ):
                row["retryAttempt" if field == "attempt" else field] = value
        steps += kind == "step.started"
        requests += kind == "model.started"
        retries += kind == "model.retry"
        tools += kind == "model.tool.completed"
        warnings += kind == "model.warning"
        reductions += kind == "context.reduced"
        if kind == "model.usage" and isinstance(data.get("usage"), dict):
            measured = data["usage"]
            measurements.append(measured)
            host += data.get("source") == "host"
            for field in [*_TOKENS, "estimatedCost"]:
                if type(measured.get(field)) in (int, float):
                    row[field] = measured[field]
        trajectory.append(row)
    ledger = checkpoint.get("ledger") or {}
    complete = bool(
        trajectory
        and trajectory[0]["type"] == "run.started"
        and trajectory[-1]["type"] == "run." + run["status"]
        and trajectory[-1]["attempt"] == run.get("attempt", 1)
    )
    usage: JsonObject = {}
    if not measurements and not ledger.get("inherited"):
        measurements = [
            item["usage"]
            for item in [*checkpoint.get("transcript", []), *checkpoint.get("activeStepTranscript", [])]
            if item.get("usage")
        ]
    currencies: set[str] = set()
    priced = 0
    cost = 0.0
    for item in measurements:
        for field in _TOKENS:
            n = item.get(field)
            if (
                n is None
                and field == "totalTokens"
                and item.get("inputTokens") is not None
                and item.get("outputTokens") is not None
            ):
                n = item["inputTokens"] + item["outputTokens"]
            if type(n) in (int, float):
                usage[field] = usage.get(field, 0) + n
        if (item.get("metadata") or {}).get("estimated") is True:
            usage["estimated"] = True
        if type(item.get("estimatedCost")) in (int, float):
            currency = (item.get("metadata") or {}).get("currency")
            currencies.add(currency if isinstance(currency, str) and re.fullmatch("[A-Z]{3}", currency) else "")
            priced += 1
            cost += item["estimatedCost"]
    if len(currencies) == 1:
        usage["estimatedCost"] = cost
        if currency := next(iter(currencies)):
            usage["currency"] = currency
    usage["costStatus"] = (
        "unknown"
        if "estimatedCost" not in usage
        else "partial"
        if not complete or priced < max(len(measurements), requests + host)
        else "estimated"
    )
    summary = {
        "runId": run["runId"],
        "status": run["status"],
        "attempts": run.get("attempt", 1),
        "events": "unavailable" if not trajectory else "recorded" if complete else "partial",
        "steps": steps if trajectory else len(checkpoint.get("stepResults", [])),
        "requests": requests,
        "retries": retries,
        "tools": tools,
        "warnings": warnings,
        "reductions": reductions,
        "usage": usage,
    }
    if ledger:
        summary.update(activeMs=ledger["activeMs"], committedTokens=ledger["tokens"])
    return {"summary": summary, "trajectory": trajectory}
