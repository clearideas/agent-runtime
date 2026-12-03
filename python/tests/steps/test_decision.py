import httpx
import pytest

from clearideas_agent_runtime import create_agent_runtime, parse_agent_manifest, parse_agent_runtime_config


@pytest.mark.parametrize("provider", ["openai", "typesafe"])
@pytest.mark.parametrize("kind", ["choice", "boolean", "score"])
async def test_native_decision_transports(monkeypatch, provider, kind):
    model = "gpt-6-luna" if provider == "openai" else "jev-latest"
    question = {"type": kind, "instructions": "Judge the evidence"}
    values = {"low": 0.25, "high": 0.75} if kind == "choice" else {"0": 0.25, "1": 0.75}
    if kind == "choice":
        question["criteria"] = {"low": "Low impact", "high": "High impact"}
    if kind == "score":
        question["criteria"] = ["Low impact", "High impact"]
    manifest = parse_agent_manifest(
        {
            "schemaVersion": "1.0",
            "id": "test",
            "steps": [
                {
                    "id": "judge",
                    "type": "decision",
                    "input": {"literal": "evidence"},
                    "question": question,
                    "decisionModel": {"ref": "judge"},
                    "outputVariable": "judgment",
                }
            ],
        }
    )
    config = parse_agent_runtime_config(
        {"version": "1.0", "decisionModels": {"judge": {"provider": provider, "model": model}}}
    )
    monkeypatch.setenv("OPENAI_API_KEY", "fixture")
    monkeypatch.setenv("TYPESAFE_AI_API_KEY", "fixture")

    async def post(self, url, *, headers, json):
        assert headers == {"Authorization": "Bearer fixture"}
        if provider == "openai":
            assert url == "https://api.openai.com/v1/decisions"
            assert json["questions"][0]["type"] == ("predicate" if kind == "boolean" else kind)
            raw = {"type": kind, "name": "decision"}
            if kind == "boolean":
                raw.update(type="predicate", probability=0.75)
            else:
                raw[kind] = "high" if kind == "choice" else 0.75
                raw["probabilities"] = [
                    {"value": k if kind == "choice" else int(k), "probability": v} for k, v in values.items()
                ]
            answers = [raw]
        else:
            assert url == "https://api.typesafe.ai/v1/systemone"
            assert json["questions"]["decision"]["type"] == ("noul" if kind == "boolean" else kind)
            answers = {
                "decision": {"type": "noul", "noul": 0.75}
                if kind == "boolean"
                else {"type": kind, kind: "high" if kind == "choice" else 0.75, "probabilities": values}
            }
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={"model": "resolved", "answers": answers, "usage": {"input_tokens": 7, "output_tokens": 2}},
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    result = await create_agent_runtime(manifest=manifest, config=config).run({"manifest": manifest})
    assert result["state"]["judgment"][{"choice": "choice", "boolean": "probabilityTrue", "score": "score"}[kind]] == (
        "high" if kind == "choice" else 0.75
    )
    assert result["usage"]["totalTokens"] == 9
