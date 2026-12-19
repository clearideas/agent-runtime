# Clear Ideas Agent Runtime

**Let your users build AI agents. Keep your application in control.**

Clear Ideas Agent Runtime is an open-source library for TypeScript and Python.
Your users define agents in YAML. Your application decides which tools,
credentials, and files each agent can use.

For example, a customer can define an agent that reviews a contract, drafts a
summary, and waits for approval. A TypeScript worker can save the run at that
point and a Python worker can resume it from the same store after approval.

- **You don't write the loop.** The manifest lists the steps: prompts,
  decisions, loops, approvals, code, webhooks and sub-runs. The runtime runs
  the tool loop, retries provider errors with backoff, repairs output that
  fails its schema, prunes or summarizes context before the window overflows,
  and asks for a final answer at the tool-call limit instead of failing. One
  prompt with one tool is a complete agent; orchestration is there when you
  need it.
- **Your application holds the authority.** A manifest can only narrow what
  the host grants, and host-enforced policies and limits cannot be raised by
  any manifest. Hooks authorize every connection, tool call, workspace,
  sandbox and command. MCP tool definitions can be pinned by digest, so a
  server cannot change them after you approve them. Workspace files are staged
  into a per-run sandbox (bubblewrap, or Docker with no network, a read-only
  root and dropped capabilities), and every command is recorded with its
  arguments, exit code and changed files. Chat histories held by a client are
  signed and bound to a tenant.
- **Recovery never guesses.** The runtime checkpoints after every model
  response and tool result, and resumes inside the step that was running, even
  mid-loop. Tool calls carry stable idempotency keys. A command cut off by a
  crash is not silently run again: the model is told it may have partly
  applied. Failures and limits park the run with its work kept until you fix
  the cause or grant more. You can edit the agent and resume, or restart from
  any completed step with the workspace state your store recorded there.
- **It runs where your application does.** Embed it in TypeScript or Python
  (checkpoints resume across the two), run it from the CLI or a worker
  process, dispatch it to remote compute, or serve agents behind an
  OpenAI-compatible API. Models, stores, sandboxes and telemetry plug in
  through adapters.

Agent Runtime is the runtime behind Clear Ideas Agents, where customers write
the agents, so nothing in a manifest can grant itself access. Apache 2.0
licensed.

## Run your first agent

Start locally with the CLI, then use the same manifest when you embed the
runtime in an application.

**Prerequisites:** Node.js 22.20.0 or newer and an OpenAI API key for this example.
No database or container runtime is required.

```sh
mkdir my-agent && cd my-agent
npm init -y
npm install --save-dev @clearideas/agent-runtime-cli
export OPENAI_API_KEY="..."
npx agent-runtime examples run variables --stream
```

Expect step progress followed by `PORTABLE_AGENT is ready.` (model wording can
vary). Runs and checkpoints are saved under `.agent-runtime/`.

Next, [create your own agent](https://agent-runtime.clearideas.com/quickstart).
The quickstart includes a complete YAML manifest and troubleshooting.

For TypeScript applications:

```sh
npm install @clearideas/agent-runtime
```

See [embedding](https://agent-runtime.clearideas.com/embedding) for a minimal host.

## Start in TypeScript and resume in Python

Both runtimes share the agent manifest and checkpoint contract 1.1.
Use the same file or SQLite store and provide the required host permissions
and adapters in each process. The [handoff tests](python/tests/interop/test_cross_resume.py)
cover both directions. See the [Python installation guide](python/README.md#install)
and [known differences](python/README.md#known-differences) for CLI, server,
and provider support.

## Run the showcase

Nine interactive demos, each showing one part of the harness at work: an agent
fixing a code base inside the sandbox, a run that pauses for approval and
resumes, scripted attacks stopped at each permission layer, an auditable
routing decision, inputs too large for one model call, and more. Scripted mode
needs no API key.

```sh
npm ci && npm run build   # from the repository root
cd examples/showcase
npm ci
npm start
```

Open http://127.0.0.1:4178. See the [showcase guide](examples/showcase/README.md)
for Docker on Windows, live models and setup checks.

## Learn three patterns

From a source checkout, `npm ci && npm run build`, then try the
[three runnable examples](examples/patterns/README.md):

- **Prompt chain:** typed invocation variables and structured final output.
- **Tool agent:** visible tool calls and recovery from a temporary read failure.
- **Approval:** persist a suspended run and resume it in a new process.

All three have a deterministic path that needs no credentials.

## Serve agents to chat apps

`agent-runtime serve` exposes manifests as models on an OpenAI-compatible
API, so chat front ends such as Open WebUI and LibreChat, and the OpenAI SDKs,
can run whole agents. From a source checkout, `npm ci && npm run build`, then
follow the [serving walkthrough](examples/serving/README.md): it starts
without a model account, and shows how to connect a chat front end.

## Documentation

[Ask a question in GitHub Discussions](https://github.com/clearideas/agent-runtime/discussions/categories/q-a) about building, embedding or running agents.

The complete documentation is available at
[agent-runtime.clearideas.com](https://agent-runtime.clearideas.com/).

- [Quickstart](https://agent-runtime.clearideas.com/quickstart)
- [Build agents](https://agent-runtime.clearideas.com/build-agents)
- [Embed Agent Runtime](https://agent-runtime.clearideas.com/embedding)
- [Connections and tools](https://agent-runtime.clearideas.com/connections-and-tools)
- [Contract reference](https://agent-runtime.clearideas.com/reference)
- [Production guide](https://agent-runtime.clearideas.com/production)

## Capabilities

- Versioned YAML and JSON agent manifests, with TypeScript APIs
- Manifest-to-graph scheduling with deterministic orchestration and dependency-safe fan-out
- Streaming model output and ordered tool execution
- Host-controlled authorization for credentials, connections, and tools
- Host-defined workspaces (code bases, document stores) accessed through
  per-run sandboxes, with command policies and an audit trail
- Native sandbox contracts for code execution and generated artifacts
- Conversation messages: declared chat histories that any step can read,
  continued one run per turn, compacted once, and optionally signed
- Durable checkpoints, suspension, fresh-process resume, and cancellation
- Cumulative model-token budgets with durable suspension and raised-limit resume
- Local, child-process, and remote execution engines
- An OpenAI-compatible server (`agent-runtime serve`) that exposes manifests
  as models to chat front ends and OpenAI SDKs
- Memory, file, and SQLite run stores; JSONL and console event sinks
- Provider-neutral model, compute, sandbox, artifact, and telemetry adapters
- OpenTelemetry integration with metadata-only attributes by default

For each run, Agent Runtime resolves the manifest's variable reads and outputs
into a dependency-aware execution plan. With parallel mode enabled, eligible
independent prompt branches execute concurrently while dependent, stateful, and
tool-enabled work remains ordered. Results commit in manifest order, preserving
deterministic orchestration while reducing elapsed time when the graph contains
independent work.

## Dependency-aware graph execution

[![Watch Agent Runtime resolve a manifest into a dependency-aware execution graph](https://clearideas.com/assets/images/agent-runtime-parallel-poster.png)](https://clearideas.com/open-source/agent-runtime#manifest-graph-execution)

[Watch the 27-second manifest graph execution demonstration](https://clearideas.com/open-source/agent-runtime#manifest-graph-execution).

## Where it fits

Agent frameworks give you primitives for writing an agent loop in code; the
sandboxing, recovery, permission checks and context limits around it are
still yours to build. Durable execution engines make code survive crashes but
leave tools, context and sandboxes to you. Sandbox services isolate commands
but do not run the agent. Agent Runtime is the whole harness in one runtime,
with the agent as data: it can be validated before it runs, stored, versioned,
edited by people who do not write code, or generated by another model.

It is as useful for one prompt with one tool as for a long orchestration. A
plain model call with no tools is simpler with a model SDK on its own.

## Repository layout

| Path                      | Purpose                                                      |
| ------------------------- | ------------------------------------------------------------ |
| `packages/agent-runtime`  | Primary `@clearideas/agent-runtime` entry point              |
| `packages/contracts`      | Versioned manifests, events, checkpoints, and schemas        |
| `packages/core`           | Deterministic execution engine and host ports                |
| `packages/runtime`        | Provider, model, connection, and secret configuration        |
| `packages/cli`            | `agent-runtime` command-line interface                       |
| `packages/server`         | OpenAI-compatible server and shared host composition         |
| `packages/step-*`         | Prompt, loop, approval, webhook, code, and sub-run executors |
| `packages/store-*`        | Local and SQLite persistence adapters                        |
| `packages/execution*`     | Execution contracts, engines, and compute adapters           |
| `packages/sandbox*`       | Sandbox contracts and provider adapters                      |
| `packages/artifacts`      | Sandboxed artifact generation                                |
| `packages/telemetry-otel` | OpenTelemetry event sink                                     |
| `docs`                    | VitePress documentation                                      |
| `examples`                | Manifests and runnable integrations                          |

## Use the repository

Requirements:

- Node.js 22.20.0 or newer
- npm 11

```bash
npm ci
npm run validate
```

Useful focused commands:

```bash
npm run build
npm test            # one summary screen; add -- --only <package> or -- --verbose
npm run check:boundaries
npm run check:docs
npm run check:tarballs
```

For the smallest browser-hosting example, see the
[Agent Runner example](examples/agent-runner/README.md) and its
[code-first video walkthrough](examples/agent-runner/WALKTHROUGH.md).

These commands are for contributors developing Agent Runtime itself. Users of
the public packages can start with the
[quickstart](https://agent-runtime.clearideas.com/quickstart), then see
[concepts](https://agent-runtime.clearideas.com/concepts),
[embedding](https://agent-runtime.clearideas.com/embedding), and
[production guidance](https://agent-runtime.clearideas.com/production).

## Included adapters

Agent Runtime packages adapters separately from the core contracts. Install
only the integrations used by the host application.

| Capability     | Included implementations      |
| -------------- | ----------------------------- |
| Models         | AI SDK provider adapter       |
| Persistence    | memory, files, and SQLite     |
| Event sinks    | JSONL and console             |
| Conditions     | JEXL                          |
| Remote compute | Modal                         |
| Sandboxes      | Docker, bubblewrap, and Modal |
| Workspaces     | local directories and memory  |
| Telemetry      | OpenTelemetry                 |

See the [adapter catalog](https://agent-runtime.clearideas.com/adapters) for
package names and integration guidance.

## Versioning and releases

Package changes use [Changesets](https://github.com/changesets/changesets):

```bash
npm run changeset
npm run version-packages
```

`version-packages` also keeps the Python distribution version in sync with the
TypeScript packages. The manual [release workflow](.github/workflows/release.yml)
builds and checks the Python wheel and source distribution, then publishes them
to PyPI through the `pypi-production` trusted publisher. It publishes the
TypeScript packages to npm and can deploy documentation in the same run.
Publishing requires the protected GitHub workflow; local checks do not publish.
For a Python-only backfill, dispatch the workflow with `publish_python_only=true`;
this skips npm publishing and documentation deployment.
See [Contributing](CONTRIBUTING.md) for release validation.

## Project policies

- [Contributing](CONTRIBUTING.md)
- [Governance](GOVERNANCE.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Security](SECURITY.md)
- [Support](SUPPORT.md)
- [Provenance](PROVENANCE.md)

## License

Agent Runtime is licensed under the Apache License 2.0. See [LICENSE](LICENSE).

Copyright 2026 Clear Ideas Incorporated. Clear Ideas is a trademark of Clear
Ideas Incorporated. See [TRADEMARKS.md](TRADEMARKS.md).
