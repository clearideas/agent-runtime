"""Direct native decision transports for Python hosts."""

import asyncio
from typing import Any

import httpx

from .._js.json import stringify
from .values import resolve_environment_reference


def _luna_content(evidence):
    if isinstance(evidence, str):
        return {"type": "input_text", "text": evidence}
    text = stringify(evidence)
    # Match the native JSON limits applied by the TypeScript OpenAI adapter.
    shaped = isinstance(evidence, dict) or (
        isinstance(evidence, list) and evidence and all(isinstance(item, dict) for item in evidence)
    )
    if shaped and len(text.encode("utf-8")) <= 256 * 1024:
        pending = [(evidence, 1)]
        count = 0
        while pending:
            value, depth = pending.pop()
            count += 1
            if count > 10000 or (isinstance(value, (dict, list)) and depth > 32):
                break
            if isinstance(value, (dict, list)):
                pending.extend((item, depth + 1) for item in (value.values() if isinstance(value, dict) else value))
        else:
            return {"type": "input_json", "data": evidence}
    return {"type": "input_text", "text": text}


def _luna_request(model, evidence, question):
    kind = question["type"]
    wire = {
        "type": "predicate" if kind == "boolean" else kind,
        "name": "decision",
        "instructions": question["instructions"],
    }
    if kind == "choice":
        wire["choices"] = [{"value": k, "description": v} for k, v in question["criteria"].items()]
    if kind == "score":
        wire["levels"] = [{"label": str(i), "description": v} for i, v in enumerate(question["criteria"])]
    return {
        "model": model,
        "input": [{"role": "user", "content": [_luna_content(evidence)]}],
        "questions": [wire],
    }


def _answer(provider, response):
    if provider == "openai":
        answers = response["answers"]
        if len(answers) != 1 or answers[0].get("name") != "decision":
            raise ValueError("Decision provider returned an unexpected answer.")
        answer = answers[0]
        if answer["type"] == "predicate":
            return {"type": "boolean", "probabilityTrue": answer["probability"]}
        if answer["type"] not in ("score", "choice"):
            raise ValueError("Decision provider refused the question.")
        values = {str(item["value"]): item["probability"] for item in answer["probabilities"]}
        if len(values) != len(answer["probabilities"]):
            raise ValueError("Duplicate decision probability.")
    else:
        if set(response["answers"]) != {"decision"}:
            raise ValueError("Decision provider returned an unexpected answer.")
        answer = response["answers"]["decision"]
        if answer["type"] == "noul":
            return {"type": "boolean", "probabilityTrue": answer["noul"]}
        values = answer["probabilities"]
    kind = answer["type"]
    return {"type": kind, kind: answer[kind], "probabilities": values}


class ConfiguredDecisions:
    def __init__(self, bindings, context=None):
        self.bindings = bindings
        self.context = context

    def has(self, ref):
        return ref in self.bindings

    async def decide(self, *, ref, input, question, signal=None) -> dict[str, Any]:
        binding = self.bindings[ref]
        provider, model = binding["provider"], binding["model"]
        if provider == "openai":
            url = "https://api.openai.com/v1/decisions"
            key_name = "OPENAI_API_KEY"
            body = _luna_request(model, input, question)
        elif provider == "typesafe":
            url = "https://api.typesafe.ai/v1/systemone"
            key_name = "TYPESAFE_AI_API_KEY"
            wire = {**question, "type": "noul" if question["type"] == "boolean" else question["type"]}
            state = input if isinstance(input, (dict, list, str)) else stringify(input)
            body = {"model": model, "state": state, "questions": {"decision": wire}}
        else:
            raise ValueError("Unknown decision provider.")
        key = resolve_environment_reference({"env": key_name}, self.context)
        if signal:
            signal.throw_if_aborted()
        async with httpx.AsyncClient(timeout=60) as client:
            task = asyncio.create_task(client.post(url, headers={"Authorization": f"Bearer {key}"}, json=body))
            remove = signal.add_listener(task.cancel) if signal else None
            try:
                response = await task
            finally:
                if remove:
                    remove()
        response.raise_for_status()
        data = response.json()
        usage = data.get("usage") or {}
        tokens = {
            k: usage[v]
            for k, v in (("inputTokens", "input_tokens"), ("outputTokens", "output_tokens"))
            if usage.get(v) is not None
        }
        if tokens:
            tokens["totalTokens"] = sum(tokens.values())
        answer = _answer(provider, data)
        native = data["answers"][0] if provider == "openai" else data["answers"]["decision"]
        confidence = native.get("confidence")
        return {
            **({"providerConfidence": confidence} if type(confidence) in (float, int) else {}),
            "provider": provider,
            "model": data.get("model") or model,
            "requestId": response.headers.get("x-request-id"),
            "answer": answer,
            "usage": tokens,
        }
