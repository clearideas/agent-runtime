"""Correlate events within an attempt using only the runtime clock."""

from typing import Any

from .._js.time import parse_ms


class EventTiming:
    def __init__(self) -> None:
        self.sequence = 0
        self.starts: dict[tuple[str, str, str | None], float] = {}
        self.requests: dict[str, str] = {}

    def annotate(self, event: dict[str, Any]) -> None:
        self.sequence = event["sequence"]
        kind, path, data = event["type"], event.get("stepPath", ""), event.get("data", {})
        if kind == "model.warning":
            code = data.get("code")
            feature = data.get("feature")
            event["data"] = data = {
                "code": code
                if code
                in ("UNSUPPORTED_SETTING", "MODEL_COMPATIBILITY_WARNING", "DEPRECATED_FEATURE", "PROVIDER_WARNING")
                else "PROVIDER_WARNING"
            }
            if feature in (
                "temperature",
                "topP",
                "topK",
                "logprobs",
                "maxOutputTokens",
                "tools",
                "toolChoice",
                "seed",
                "responseFormat",
                "stopSequences",
                "presencePenalty",
                "frequencyPenalty",
            ):
                data["feature"] = feature
        if not kind.startswith(("model.", "step.")) or kind.endswith(".delta"):
            return
        now = parse_ms(event["timestamp"])
        fields: dict[str, Any] = {}
        tool = kind.startswith("model.tool.")
        key = (
            path,
            "tool" if tool else "step" if kind.startswith("step.") else "model",
            data.get("toolCallId") if tool else None,
        )
        if kind == "model.started":
            self.requests[path] = event["id"]
        request_id = self.requests.get(path)
        if request_id and kind.startswith("model.") and not kind.endswith(".delta") and data.get("source") != "host":
            fields["requestId"] = request_id
        if kind in ("model.started", "step.started", "model.tool.started"):
            self.starts[key] = now
        if kind == "model.tool.completed":
            fields["outcome"] = "rejected" if data.get("rejected") else "failed" if data.get("failed") else "success"

        def finish(k: tuple[str, str, str | None], name: str) -> None:
            start = self.starts.pop(k, None)
            if start is not None:
                fields[name] = max(0, int(now - start))

        if kind in ("model.completed", "model.retry"):
            finish(key, "latencyMs")
        if kind in ("model.tool.completed", "step.completed", "step.failed", "step.skipped"):
            finish(key, "durationMs")
        model_key = (path, "model", None)
        if kind == "step.failed" and request_id and model_key in self.starts:
            fields["requestId"] = request_id
            finish(model_key, "latencyMs")
        if kind in ("step.completed", "step.failed", "step.skipped"):
            self.requests.pop(path, None)
        if fields:
            event["data"] = {**data, **fields}
