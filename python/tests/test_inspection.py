from clearideas_agent_runtime.config.providers import price_model_result
from clearideas_agent_runtime.config.schema import parse_agent_runtime_config
from clearideas_agent_runtime.core.event_timing import EventTiming
from clearideas_agent_runtime.core.inspection import inspect_execution


def test_profile_cache_rates_and_unknown_usage():
    rates = {
        "currency": "USD",
        "inputPerMillion": 2,
        "outputPerMillion": 8,
        "cachedInputPerMillion": 1,
        "cacheWritePerMillion": 4,
    }
    config = parse_agent_runtime_config(
        {"version": "1.0", "models": {"primary": {"provider": "openai", "model": "sample", "pricing": rates}}}
    )
    assert config["models"]["primary"]["pricing"] == rates
    usage = {
        "inputTokens": 100,
        "outputTokens": 20,
        "cachedInputTokens": 30,
        "cacheWriteTokens": 10,
        "reasoningTokens": 5,
    }
    result = {"transcript": [{"usage": usage}]}
    assert price_model_result(result, rates)["transcript"][0]["usage"]["estimatedCost"] == 350 / 1e6
    assert "estimatedCost" not in usage
    for unpriced in ({"totalTokens": 4}, {**usage, "estimatedCost": 0}, {**usage, "inputTokens": 2}):
        result = {"transcript": [{"usage": unpriced}]}
        assert price_model_result(result, rates) == result


def test_projection_redacts_content_and_correlates_retries():
    events = []
    timer = EventTiming()
    for i, kind in enumerate(
        [
            "run.started",
            "model.started",
            "model.retry",
            "model.started",
            "model.completed",
            "model.usage",
            "run.completed",
        ],
        1,
    ):
        event = {
            "type": kind,
            "runId": "r",
            "id": str(i),
            "sequence": i,
            "timestamp": f"2026-01-01T00:00:0{i}.000Z",
            "data": {"message": "private", "usage": {"inputTokens": 10, "outputTokens": 5, "estimatedCost": 1}},
        }
        timer.annotate(event)
        events.append(event)
    report = inspect_execution({"runId": "r", "status": "completed"}, events[::-1])
    assert "private" not in str(report)
    assert report["trajectory"][2]["latencyMs"] == 1000
    assert report["trajectory"][2]["requestId"] == "2"
    assert report["summary"]["usage"]["totalTokens"] == 15
    assert report["summary"]["usage"]["costStatus"] == "partial"
