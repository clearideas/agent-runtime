---
title: Agent manifests and agent run manifests
description: Define reusable agents and start runs with validated runtime inputs.
---

# Agent manifests and agent run manifests

## Agent manifest

An agent manifest declares models, input variables, connections, workspaces,
steps, limits, and output behavior.

Use `metadata` for inert application data. Use namespaced `extensions` for
behavior implemented by an application adapter.

<<< ../examples/manifests/release-brief.agent.yaml

Connection bindings default to model MCP. In TypeScript or Python, add
`expose: [sandbox]` to a binding to use its selected read tools from an
authorized run sandbox command. Use `[model, sandbox]` to request both
surfaces. The host connection must allow each requested surface. The setting
is optional and works with the existing manifest version.
[Connection configuration and examples](./connections-and-tools.md#mcp-commands-in-a-run-sandbox).

## Agent variable declarations

Each declaration describes one top-level input:

```yaml
variables:
  - key: audience
    type: string
    requiresOverride: true
    description: Intended readers.
  - key: style
    type: object
    value:
      tone: direct
      maxWords: 180
```

`value` sets the agent default. `requiresOverride: true` requires every new run
to supply the variable, including declarations that also contain a default.

Variable keys are top-level names and cannot contain dots. Dot notation
reads a property inside an object value: <code v-pre>{{ style.tone }}</code>
reads the `tone` property of the `style` variable.

## Agent run manifest

An agent run manifest references an agent and supplies runtime values:

<<< ../examples/manifests/release-brief.run.yaml

A run may override any declared variable and must supply every variable marked
`requiresOverride: true`. Agent Runtime applies run values after agent defaults.

Set `execution.mode` to `parallel` to have Agent Runtime resolve manifest
variable dependencies into execution waves and schedule eligible independent
prompt branches concurrently:

```yaml
schemaVersion: "1.0"
agent:
  ref: research-brief.agent.yaml
execution:
  mode: parallel
  maxConcurrency: 4
budget:
  maxTotalTokens: 100000
variables:
  - key: topic
    value: Remote MCP clients
```

The default mode is `sequential`. In parallel mode, Agent Runtime derives a
dependency-aware execution plan from template and condition references, step
outputs, and manifest order. It waits when a step consumes a prior
`outputVariable`, fans eligible independent prompt branches out, and commits
each wave in manifest order. Tool-enabled prompts, loops, approvals, webhooks,
code, sub-runs, and steps with runtime extensions remain ordered. Tool calls
within a prompt step also remain ordered.

An optional `budget.maxTotalTokens` limits cumulative reported model tokens
across all attempts. Once consumed usage reaches the limit, Agent Runtime saves
the active prompt continuation and suspends before another model call. Because
the budget is shared, budgeted runs execute sequentially even when parallel
mode is requested.

Use the embedding API to start the same run:

```ts
await agentRuntime.run({
  agentRunManifest: {
    schemaVersion: "1.0",
    agent: { ref: "release-brief.agent.yaml" },
    execution: { mode: "parallel", maxConcurrency: 4 },
    budget: { maxTotalTokens: 100000 },
    variables: [{ key: "audience", value: "partners" }],
  },
});
```

Run overrides use complete values:

```ts
{
  variables: [
    { key: "audience", value: "partners" },
    { key: "style", value: { tone: "concise", maxWords: 120 } },
  ];
}
```

Overrides must use exact declared keys. Unknown keys, duplicate overrides, and
values that do not match the declared type fail before the run is created. An
override replaces the complete variable value; nested values are not
deep-merged.

Supported types are `string`, `number`, `boolean`, `object`, `array`, and
`json`. The `json` type accepts an object or array.

## Conversation messages

An agent declares that it accepts a conversation history with a top-level
`messages` block; an agent run manifest supplies the history and, on later
turns, the signature from the previous run:

```yaml
# Agent manifest
messages:
  required: true
  maxMessages: 40

steps:
  - id: answer
    type: prompt
    systemPrompt: You are a support assistant.
    history: all
    includeInFinalOutput: true
```

```yaml
# Agent run manifest
schemaVersion: "1.0"
agent:
  ref: support.agent.yaml
messages:
  - role: user
    content: Can I make the link expire?
```

A step's `history` (`all`, or `{ last: N }` with optional `summary`, `insert`,
and `media`) selects the turns a prompt step inserts and narrows the step's
`messages` variable. A declaring manifest reserves the `messages` variable
name. See [Conversation messages](./conversations.md).

<<< ../examples/manifests/moderated-chat.run.yaml

## Step output variables

`outputVariable` writes a step result to top-level execution state. Step output
variables do not require agent variable declarations.

`outputVariable` must be a top-level key and cannot contain dots. If a step
returns an object into `brief`, later steps can read `brief.draft` or
`brief.review` with dot notation.

## Final output

Set `includeInFinalOutput: true` on each top-level step whose output belongs in
the run result. When several steps are selected, their outputs follow manifest
order. When none are selected, Agent Runtime returns the last completed step
output.

## Template expressions

Templates use <code v-pre>{{ path.to.value }}</code>. Missing values render as
an empty string. Objects and arrays render as JSON. Template lookup is
case-insensitive, while stored paths retain their declared spelling. Template
interpolation applies only to legacy prompt and system-prompt text and to text
parts in complete message histories. Tool payloads, metadata, provider options,
media sources, and conversation history inserted by `history` are never
interpolated. Direct JEXL variable access is
case-sensitive. Template-wrapped <code v-pre>{{ path }}</code> operands in
conditions are resolved case-insensitively. Webhook, approval, code, and sub-run
fields are passed to their adapters as declared.

## Model selection

Explicit provider and model:

```yaml
model:
  provider: anthropic
  model: claude-sonnet-4-5
```

Model profile:

```yaml
model:
  ref: quality
```

A prompt step may override the manifest model.

`options` accepts an AI SDK `providerOptions` object keyed by provider. Its keys
and values are provider-specific. For example:

```yaml
model:
  provider: openai
  model: gpt-5.6
  options:
    openai:
      reasoningEffort: low
```

## Structured output

`outputSchema` is a JSON Schema object passed through the model adapter:

```yaml
variables:
  - key: text
    type: string
    value: Please explain durable checkpoints.

steps:
  - id: classify
    type: prompt
    prompt: Classify {{ text }}.
    outputSchema:
      type: object
      additionalProperties: false
      required: [category, confidence]
      properties:
        category:
          type: string
          enum: [question, request, feedback]
        confidence:
          type: number
    outputVariable: classification
```

Choose a model/provider combination that supports structured output and declare
that capability in its model profile.

## Conditions

`when` uses the registered condition evaluator. The standard CLI uses JEXL:

```yaml
variables:
  - key: priority
    type: string
    value: normal

steps:
  - id: classify
    type: prompt
    prompt: Classify the request and return a confidence score.
    outputSchema:
      type: object
      additionalProperties: false
      required: [confidence]
      properties:
        confidence:
          type: number
    outputVariable: classification

  - id: escalate
    type: prompt
    when: classification.confidence < 0.7 || priority == "high"
    prompt: Explain why this item needs review.
```

Skipped steps still advance the durable checkpoint.

## Collection loops

<<< ../examples/manifests/collection-loop.agent.yaml

The loop executes children sequentially and checkpoints nested progress.
`source` may resolve to an array, an object containing an array, a JSON-encoded
array, or delimited text.

## Goal loops

<<< ../examples/manifests/evaluator-loop.agent.yaml

`maxIterations` is required for goal loops.

## Standard steps

Webhook:

```yaml
- id: notify
  type: webhook
  url: https://hooks.example.com/agent
  method: POST
  body:
    status: completed
  timeoutMs: 10000
  retries: 2
  idempotencyKey: release-notification-v1
```

Every attempt of a webhook step sends an `Idempotency-Key` header. Without an
explicit `idempotencyKey`, the key is `<runId>:<execution key>`: the step id
for a top-level step, and the step path with each enclosing loop's iteration
for a step inside a loop (for example `run_1:each[2]/notify`). Retries and
resumed executions reuse the key; separate loop iterations never share one.

Approval:

```yaml
- id: confirm
  type: approval
  prompt: Approve publishing this result?
  action: pause
  onReject: continue
```

`onReject` decides what a rejection does: `fail` (default), `cancel`,
`complete`, or `continue`. See
[Execution policies](./execution-policies.md#approvals).

Code:

```yaml
variables:
  - key: items
    type: array
    value: [one, two, three]

steps:
  - id: calculate
    type: code
    language: python
    timeoutMs: 30000
    code: |
      import json, os
      with open(os.environ["AGENT_VARIABLES_FILE"]) as source:
          variables = json.load(source)
      print(json.dumps({"count": len(variables["items"])}))
```

Sub-run:

```yaml
variables:
  - key: request
    type: object
    value:
      question: How should this request be handled?

steps:
  - id: specialist
    type: sub-run
    manifestRef: agents/specialist.yaml
    variableMappings:
      question: request.question
    outputVariable: specialistAnswer
```

Host adapters authorize network access, approvals, sandboxes, and sub-runs.

## Execution policies

The optional `policies` block, on the manifest or on a step, decides how the
run handles oversized input, model errors, invalid output, the tool-call
limit, and failed steps:

```yaml
policies:
  context:
    strategy: summarize-or-prune
    trigger:
      contextRatio: 0.8
  toolCallLimit: finalize
  modelRetry:
    maxAttempts: 3
  onError: fail
```

See [Execution policies](./execution-policies.md) and
[Context management](./context-management.md).

A step failure that `onError` does not handle blocks the run for its host
unless the error is fatal (`onFailure: pause`, the default); set
`policies.onFailure: fail` on the manifest to fail the run instead.

## Limits

The optional `limits` block bounds the manifest (`maxSteps`), prompt input and
output, tool calls per prompt step, and the run itself. Run limits stop a
runaway run; their defaults are far above normal use, and a manifest may
lower or raise them:

```yaml
limits:
  maxToolCallsPerIteration: 40
  maxTotalTokens: 5000000
  maxRunActiveMs: 7200000
  maxLoopIterations: 500
  sandbox:
    maxCommands: 400
```

A run that reaches a run limit is blocked until a higher limit is granted, by
changing these values (a resume accepts it) or with `limits` on the resume
request. Sandbox usage can only go as high as the host allows. See
[Run limits](./execution-policies.md#run-limits).
