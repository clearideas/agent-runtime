---
title: Clear Ideas Agent Runtime
description: Embed customer-defined agents in TypeScript or Python. Control access to tools and files, pause for approval, and resume runs in either language.
layout: doc
aside: false
---

<div class="runtime-hero">

# Let your users build AI agents. Keep your application in control.

Clear Ideas Agent Runtime is an open-source library for TypeScript and Python.
Your users define agents in YAML. Your application decides which tools,
credentials, and files each agent can use.

For example, a customer can define an agent that reviews a contract, drafts a
summary, and waits for approval. A TypeScript worker can save the run at that
point and a Python worker can resume it from the same store after approval.

</div>

- **You don't write the loop.** The runtime runs the tool loop, retries
  provider errors, repairs invalid output and manages context. One prompt with
  one tool is a complete agent; prompts, decisions, loops, approvals, code and
  sub-runs are there when you need them.
- **Your application holds the authority.** A manifest can only narrow what
  the host grants. Hooks authorize every connection, tool call, workspace and
  command; MCP tool definitions can be pinned; workspace commands run in a
  per-run sandbox and are recorded.
- **Recovery never guesses.** The runtime checkpoints after every model
  response and tool result and resumes inside the running step. Tool calls
  carry idempotency keys, and a command cut off by a crash is not silently run
  again.
- **It runs where your application does.** TypeScript or Python with
  cross-language resume, the CLI, a worker process, remote compute, or an
  OpenAI-compatible API.

```sh
npm install @clearideas/agent-runtime
```

Agent Runtime is open source under Apache 2.0 and is the runtime behind Clear
Ideas Agents. To see the harness at work before writing anything, try the
[showcase](./showcase.md).

<div class="runtime-grid">
  <a class="runtime-card" href="./quickstart">
    <strong>Quick start</strong>
    <span>Install the CLI and run your first agent.</span>
  </a>
  <a class="runtime-card" href="./build-agents">
    <strong>Build agents</strong>
    <span>Learn prompt chains, routing, loops, tools, and approvals.</span>
  </a>
  <a class="runtime-card" href="./embedding">
    <strong>Embed Agent Runtime</strong>
    <span>Compose the TypeScript API inside an application.</span>
  </a>
  <a class="runtime-card" href="./remote-execution">
    <strong>Remote execution</strong>
    <span>Run agents through HTTPS workers or remote compute adapters.</span>
  </a>
</div>

## How it fits together

<div class="runtime-flow">
  <div><strong>Agent manifest</strong><br/><small>Reusable definition</small></div>
  <span>→</span>
  <div><strong>Agent run manifest</strong><br/><small>Reference and inputs</small></div>
  <span>→</span>
  <div><strong>Execution graph</strong><br/><small>Resolved dependencies and scheduling</small></div>
  <span>→</span>
  <div><strong>Adapters</strong><br/><small>Storage and compute</small></div>
</div>

The agent manifest defines the agent. An agent run manifest references that
definition and supplies invocation values. Host configuration selects model
providers, credentials, and connections. Adapters connect persistence, compute,
sandbox providers, and telemetry.

Agent Runtime resolves manifest variable dependencies into an execution plan.
Sequential mode follows manifest order. Parallel mode schedules eligible
independent prompt branches concurrently, then commits their results in
manifest order; dependent, stateful, and tool-enabled work remains ordered.

Authorization policies, sandbox contracts, checkpoints, and execution engines
are part of the runtime. Agent manifests may narrow
host-authorized connections and tools, but cannot grant themselves credentials
or broader access. The host selects infrastructure integrations through
adapters; see the [adapter catalog](./adapters.md) for included packages and
extension points.

## Choose a path

| Goal                           | Start here                                          |
| ------------------------------ | --------------------------------------------------- |
| Try Agent Runtime locally      | [Quick start](./quickstart.md)                      |
| Learn the agent patterns       | [Build agents](./build-agents.md)                   |
| Use local or hosted models     | [Models and providers](./models-and-providers.md)   |
| Add MCP or application tools   | [Connections and tools](./connections-and-tools.md) |
| Add Agent Runtime to a service | [Embed Agent Runtime](./embedding.md)               |
| Choose packaged integrations   | [Adapter catalog](./adapters.md)                    |
| Run on ad hoc compute          | [Remote execution](./remote-execution.md)           |
| Prepare a hosted deployment    | [Production guide](./production.md)                 |

Need help with an agent? [Ask a question in GitHub Discussions](https://github.com/clearideas/agent-runtime/discussions/categories/q-a).

## Execution model

- Agent manifests are YAML or JSON documents containing serializable values.
- Model, persistence, compute, sandbox, and telemetry integrations use adapters.
- Checkpoints record committed state and nested progress.
- Agent manifests resolve into dependency-aware execution plans.
- Parallel mode can fan out eligible prompt branches while preserving
  deterministic orchestration and manifest-order commits.
- Stateful steps and tool calls remain sequential.
- Runtime policy and host configuration authorize credentials, connections,
  tools, network access, and compute.
