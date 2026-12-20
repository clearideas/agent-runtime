---
title: Events and streaming
description: Stream model output, observe lifecycle events, implement callbacks, and reconnect remote clients.
---

# Events and streaming

## Interactive CLI

```sh
agent-runtime run ./agent.yaml --stream --format pretty
```

Model text is written to stdout. Lifecycle progress is written to stderr.
Reasoning deltas require `--show-reasoning`.

For a client or shell pipeline:

```sh
agent-runtime run ./agent.yaml --format ndjson
```

Each line is a JSON event or terminal result. `--format json` emits a completion
summary without prompts, variables, transcripts, or model output.

## Event sinks as callbacks

Embedding hosts subscribe with one or more `EventSink` implementations:

```ts
import type { EventSink } from "@clearideas/agent-runtime-core";

const callbacks: EventSink = {
  async emit(event) {
    switch (event.type) {
      case "model.text.delta":
        process.stdout.write(String(event.data?.delta ?? ""));
        break;
      case "step.completed":
        await publishProgress(event.runId, event.stepId);
        break;
      case "run.failed":
        await incrementFailureMetric(event.runId);
        break;
    }
  },
};
```

Pass it in `new AgentRuntime({ eventSinks: [callbacks], ... })`.

By default, sink failures call `onEventSinkError` without failing the run. Set
`eventSinkFailurePolicy: "fail-run"` when event delivery is required for the
run. A sink failure cannot reverse a saved checkpoint or completed run.

## Ordering

Events carry:

```ts
{
  id: string
  runId: string
  attempt?: number
  sequence: number
  timestamp: string
  type: string
  stepId?: string
  stepPath?: string
  data?: JsonObject
  payload?: JsonObject
}
```

Order by `(runId, attempt ?? 1, sequence)`. Sequence numbers restart for each
resumed attempt. Remote streams use `{ attempt, sequence }` as a reconnect
cursor. Agent Runtime emits event values in `data`. Adapter-provided events may
also contain `payload`.

## Remote streaming

`ExecutionClient.follow()` reconnects a remote event stream without replaying
events already delivered:

```ts
const followed = await client.follow(handle, {
  onEvent: (event) => sendToBrowser(event),
  reconnectDelayMs: 500,
  maximumReconnects: 5,
  signal,
});
```

An execution engine's `events()` implementation must replay events strictly
after the supplied cursor and end only when execution is terminal.

## OpenTelemetry

Add `OpenTelemetryEventSink` alongside application callbacks:

```ts
import { OpenTelemetryEventSink } from "@clearideas/agent-runtime-telemetry-otel";

const telemetry = new OpenTelemetryEventSink();

const agentRuntime = new AgentRuntime({
  eventSinks: [callbacks, telemetry],
  // model and step adapters
});

await telemetry.end();
```

The sink records run, step, model, and tool metadata. It excludes prompt text,
variable values, model output, and tool payloads.

The [Showcase](./showcase.md) demonstrates streaming runtime events to a
browser in both local and remote execution. Its hosts use browser event sinks;
to add tracing, register OpenTelemetryEventSink alongside those sinks as shown
above. Configure OTEL_TRACES_EXPORTER=otlp and OTEL_EXPORTER_OTLP_ENDPOINT
for an OpenTelemetry collector.

To follow a [trajectory](./concepts.md#agent-trajectory) across a pause, group
events by run ID and sort by attempt, then sequence. For example, check whether
an approval completed before the agent called a tool.

## Inspect a run

A trajectory describes one run across its attempts. A conversation can contain
many runs. Use either CLI with the same local store.

```sh
agent-runtime inspect run-42 --format pretty
agent-runtime inspect run-42 --format summary
agent-runtime trajectory run-42
agent-runtime-py trajectory run-42 --format json --events ./events.jsonl
```

`inspect` still returns the full persisted record by default, which may contain
sensitive content. Use `--format summary` for a compact JSON report. The
trajectory command prints the ordered event outline or returns both
`summary` and `trajectory` as JSON. Hosts can call `inspectExecution(run, events, checkpoint)`
or Python's `clearideas_agent_runtime.core.inspect_execution` directly.

Rows are sorted by attempt and sequence. They omit text and reasoning deltas,
tool arguments, results, raw errors and provider metadata. Names and identifiers
remain visible. Protect the source logs. When events are missing, the report
can use checkpoint usage and shows the event log as unavailable. Counts describe
observed events only. A recorded start and end cannot prove every event arrived.
A partial cost is the sum of known estimates. Unknown cost is distinct from zero.

Each `model.started` event ID is the runtime request ID. Match `data.requestId`
on warnings, retries, completions and usage. A retry starts a fresh request.
`latencyMs` measures elapsed time to completion, retry or an associated step
failure. Step and tool `durationMs` measure time between lifecycle events, which
can include time waiting for parallel work to commit. Tool outcomes distinguish
success, failure and rejection. A rejected tool can have no start or duration.
Decision calls carry `purpose: decision` and summarization uses `purpose: summarize`.

The AI SDK adapter maps warnings to `UNSUPPORTED_SETTING`,
`MODEL_COMPATIBILITY_WARNING`, `DEPRECATED_FEATURE` or `PROVIDER_WARNING`.
The Python adapter reports supported diagnostics for dropped log probabilities
and schema fallback. The SDKs can produce different warnings. The adapters
omit provider warning text. OpenTelemetry includes request IDs, warning codes,
tool outcomes, retry delays, cache writes and estimated costs when available.

## Event catalog

The supported event families are:

| Family      | Events                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Run         | `run.started`, `run.resumed`, `run.suspended`, `run.interrupted`, `run.completed`, `run.failed`, `run.cancelled`, `run.heartbeat`    |
| Step        | `step.started`, `step.skipped`, `step.completed`, `step.failed`                                                                      |
| Model       | `model.started`, `model.text.delta`, `model.reasoning.delta`, `model.usage`, `model.completed`, `model.retry`, `model.warning`       |
| Tool        | `model.tool.requested`, `model.tool.started`, `model.tool.completed`                                                                 |
| Context     | `context.reduced`                                                                                                                    |
| Loop        | `loop.iteration.started`, `loop.iteration.completed`, `loop.iteration.skipped`, `loop.goal.met`                                      |
| Standard    | approval, webhook, code execution, and sub-run lifecycle events                                                                      |
| Storage     | `checkpoint.saved`, `artifact.created`                                                                                               |
| Workspaces  | `workspace.bound`, `workspace.committed`, `sandbox.opened`, `sandbox.command.started`, `sandbox.command.completed`, `sandbox.closed` |
| Diagnostics | `diagnostic`                                                                                                                         |

Notes on recent additions:

- `run.suspended` carries `reason` and `kind` (`awaiting-input`,
  `awaiting-child`, `awaiting-budget`, `awaiting-host`, `paused`, or `other`);
  for `awaiting-host`, `details.cause` is `limit` (with `limit`, `used`, and
  `value`) or `error` (with the error's code and message).
  `run.interrupted` carries `reason`. See
  [run states](./persistence-and-recovery.md#run-states).
- `run.started` carries `seededFrom` when the run was
  [restarted from a step](./persistence-and-recovery.md#restart-from-a-step).
- `step.failed` with `handled: true` means an `onError: continue` policy
  recorded the failure and the run continues; with `paused: true`, the failure
  blocked the run.
- `workspace.committed` reports a step commit point for one read-write
  workspace: the step, counts of created, modified, and deleted files, and the
  store's token, if any. See
  [Workspaces](./workspaces.md#step-commit-points).
- Diagnostics from recovery: `LOOP_RESUME_STATE_UNRECOGNIZED`,
  `STEP_RESTARTED_AFTER_MANIFEST_CHANGE`, `TOOL_CALL_IN_DOUBT`,
  `WORKSPACE_CHANGES_NOT_SAVED`, `WORKSPACE_SYNC_FAILED_PREVIOUSLY`.
- `model.started`, `model.completed`, and `model.usage` carry
  `purpose: "summarize"` for summarizer calls. Usage reported by a host
  summarizer adapter arrives as `model.usage` with `source: "host"`.
- `model.retry` carries `reason` (`retryable-error`, `context-overflow`,
  `invalid-output`, `empty-output`, or `truncated-output`) and `attempt`. A
  streaming client should discard the step's partial text when it arrives.
- `context.reduced` carries `scope`, `strategy`, `reason`, and byte sizes. See
  [Context management](./context-management.md#events). Run-level
  conversation compaction uses `scope: "messages"` and has no `stepId`.
- `run.started` for an agent that declares conversation messages carries
  `messages: { count, signedCount, verified, ingestedArtifacts, compaction }`;
  `sub-run.started` carries `forwardedMessages` when a step forwards history.
  Neither carries message content. See
  [Conversation messages](./conversations.md#events).
- `model.tool.completed` carries `rejected: true` for calls that were answered
  with an error instead of being run.
- Diagnostics codes include `TOOLS_UNAVAILABLE`, `TOOL_CALL_LIMIT_REACHED`,
  `USAGE_ESTIMATED`, `CONTEXT_SUMMARY_FAILED`, `COMPACTION_LIMIT_REACHED`, and
  `RUN_ENDED_BY_STEP`.

Consumers must ignore unknown event types so compatible additions do not break
clients.

## Privacy

Raw event sinks, including `JsonlEventSink`, receive complete events. The CLI's
local JSONL sink omits transient text and reasoning deltas and redacts common
credential fields. OpenTelemetry records metadata by default. Configure
retention, access control, and redaction for each custom sink.
