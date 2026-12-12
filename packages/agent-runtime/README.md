# `@clearideas/agent-runtime`

**Let your users build AI agents. Keep your application in control.**

Clear Ideas Agent Runtime is an open-source library for TypeScript and Python.
Your users define agents in YAML. Your application decides which tools,
credentials, and files each agent can use.

For example, a customer can define an agent that reviews a contract, drafts a
summary, and waits for approval. A TypeScript worker can save the run at that
point and a Python worker can resume it from the same store after approval.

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
- **It runs where your application does.** In-process, from the CLI, in a
  worker process, on remote compute, or behind an OpenAI-compatible API.
  Checkpoints resume in the
  [Python runtime](https://pypi.org/project/clearideas-agent-runtime/) too.

[Documentation](https://agent-runtime.clearideas.com/) ·
[GitHub repository](https://github.com/clearideas/agent-runtime)

## Install

```sh
npm install @clearideas/agent-runtime
```

Requires Node.js 22.20.0 or newer.

## Minimal TypeScript host

Set `OPENAI_API_KEY`, save this as `agent.ts`, and run `node agent.ts`:

```ts
import { createAgentRuntime, defineAgent } from "@clearideas/agent-runtime";
const manifest = defineAgent({
  schemaVersion: "1.0",
  model: { provider: "openai", model: "gpt-5.6" },
  steps: [
    {
      id: "hello",
      type: "prompt",
      prompt: "Explain checkpoints in one sentence.",
      includeInFinalOutput: true,
    },
  ],
});
console.log((await createAgentRuntime({ manifest }).run({})).output);
```

The default store is in memory. Pass a durable `runStore` to recover across
processes. See [embedding](https://agent-runtime.clearideas.com/embedding) for
adapter overrides, resource ownership, and installing individual packages.

## What is included

The package exports the standard Agent Runtime composition:

- versioned Agent Manifest and Agent Run Manifest contracts;
- the execution core, checkpoints, resume, cancellation, and ordered events;
- model profiles and AI SDK model-provider configuration;
- MCP connections with credential references, connection modes, tool
  allowlists, and host authorization hooks;
- prompt, loop, approval, webhook, code, and sub-run step contracts and
  executors;
- conversation messages: declared chat histories, step-level history
  selection, run-level compaction, and HMAC-signed output histories;
- local persistence and local or remote execution interfaces.

Authorization policy and sandbox contracts are native runtime capabilities.
Concrete compute, sandbox, persistence, artifact, and telemetry providers are
available as separate `@clearideas/agent-runtime-*` packages so applications
install only the infrastructure they use. The project includes Docker and Modal
sandbox providers, SQLite persistence, generated-file handling, Modal compute,
and OpenTelemetry.

## Dependency-aware graph execution

[![Watch Agent Runtime resolve a manifest into a dependency-aware execution graph](https://clearideas.com/assets/images/agent-runtime-parallel-poster.png)](https://clearideas.com/open-source/agent-runtime#manifest-graph-execution)

[Watch the 27-second manifest graph execution demonstration](https://clearideas.com/open-source/agent-runtime#manifest-graph-execution).

At run time, Agent Runtime resolves manifest variable reads and outputs into a
dependency-aware execution plan. Parallel mode concurrently schedules eligible
independent prompt branches, keeps dependent and effectful work ordered, and
commits results in manifest order. This preserves deterministic orchestration
while substantially reducing elapsed time for agents with enough independent
work.

## Use the CLI

For a first local run:

```sh
npm install --save-dev @clearideas/agent-runtime-cli
npx agent-runtime examples list
npx agent-runtime examples run variables --stream
```

The CLI persists runs and events locally by default.

## Documentation

The complete guides and reference are available at
[agent-runtime.clearideas.com](https://agent-runtime.clearideas.com/).

- [Quickstart](https://agent-runtime.clearideas.com/quickstart)
- [Build agents](https://agent-runtime.clearideas.com/build-agents)
- [Embed Agent Runtime](https://agent-runtime.clearideas.com/embedding)
- [Connections and tools](https://agent-runtime.clearideas.com/connections-and-tools)
- [Adapter catalog](https://agent-runtime.clearideas.com/adapters)
- [Contract reference](https://agent-runtime.clearideas.com/reference)
- [Production guide](https://agent-runtime.clearideas.com/production)

Licensed under the Apache License 2.0.
