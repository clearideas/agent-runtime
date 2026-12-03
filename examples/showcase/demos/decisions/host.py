import json
import os
import uuid
from pathlib import Path

from clearideas_agent_runtime import FileAgentManifestSource, create_agent_runtime, load_agent_runtime_config

from lib.demo import ShowcaseDemo
from lib.host_kit import run_sync, summarize_result

directory = Path(__file__).resolve().parent
manifest = run_sync(FileAgentManifestSource(str(directory), "agent.yaml").load_manifest())
samples = json.loads((directory / "samples.json").read_text())
provider = os.getenv("SHOWCASE_DECISION_PROVIDER", "openai")
if provider not in ("openai", "typesafe"):
    raise ValueError("Unknown SHOWCASE_DECISION_PROVIDER.")
config_name = "jev.config.yaml" if provider == "typesafe" else "runtime.config.yaml"
config = run_sync(load_agent_runtime_config(directory / config_name))


def live_enabled(context):
    return bool(
        context.environment["sandbox"]["isolated"]
        and os.getenv("TYPESAFE_AI_API_KEY" if provider == "typesafe" else "OPENAI_API_KEY")
    )


class ScriptedDecisions:
    def has(self, ref):
        return ref == "triage"

    async def decide(self, *, input, **kwargs):
        probabilities = next(
            (row["probabilities"] for row in samples if row["text"] == input),
            {"billing": 0.25, "technical": 0.25, "review": 0.50},
        )
        return {
            "provider": "fixture",
            "model": "ticket-samples",
            "answer": {
                "type": "choice",
                "choice": max(probabilities, key=probabilities.__getitem__),
                "probabilities": probabilities,
            },
            "usage": {"totalTokens": 0},
        }


class LocalQueues:
    async def execute(self, request, **kwargs):
        return {"runId": str(uuid.uuid4()), "output": {"queue": request["manifestReference"]}}


class Decisions(ShowcaseDemo):
    id = "decisions"
    title = "Route a support ticket"
    summary = "See a decision's probabilities select a team or send a ticket to review."
    tagline = "Decisions"
    features = ["Decision step", "Probabilities", "Conditional routing"]
    sources = [
        {
            "path": "demos/decisions/agent.yaml",
            "language": "yaml",
            "caption": "Choice criteria and the three conditional handoffs.",
        },
        {"path": "demos/decisions/" + config_name, "language": "yaml", "caption": "The host's decision binding."},
        {
            "path": "demos/decisions/host.py",
            "language": "python",
            "caption": "The scripted and live adapters and local queue handoff.",
        },
    ]

    async def describe(self, context):
        return {
            "samples": samples,
            "question": manifest["steps"][0]["question"],
            "binding": config["decisionModels"]["triage"],
            "liveEnabled": live_enabled(context),
        }

    async def run(self, context, request, emit, signal):
        ticket = request.options.get("ticket")
        if not isinstance(ticket, str) or not ticket.strip() or len(ticket) > 4000:
            raise ValueError("Enter a ticket of 1–4000 characters.")
        if request.mode == "live" and not live_enabled(context):
            raise ValueError("Live decisions require an isolated showcase and a configured decision provider key.")

        class Sink:
            def emit(self, event):
                emit({"kind": "event", "event": event})

        runtime = create_agent_runtime(
            manifest=manifest,
            config=config,
            sub_runs=LocalQueues(),
            event_sinks=[Sink()],
            decisions=ScriptedDecisions() if request.mode == "scripted" else None,
        )
        run_id = str(uuid.uuid4())
        emit(
            {
                "kind": "accepted",
                "runId": run_id,
                "mode": request.mode,
                "sandbox": context.environment["sandbox"]["kind"],
            }
        )
        result = await runtime.run(
            {"manifest": manifest, "runId": run_id, "variables": [{"key": "ticket", "value": ticket}], "signal": signal}
        )
        emit({"kind": "result", "result": summarize_result(result)})


demo = Decisions()
