# Clear Ideas Agent Runtime CLI

The command-line host for
[Agent Runtime](https://www.npmjs.com/package/@clearideas/agent-runtime), an
open-source agent harness you embed in your own application. The
`agent-runtime` CLI validates and runs agent manifests, resumes stored runs,
inspects events, starts worker processes, and serves manifests over an
OpenAI-compatible API.

Install it in a project and run it with `npx`:

```sh
npm install --save-dev @clearideas/agent-runtime-cli
npx agent-runtime examples list
```

The CLI stores run state and events locally by default.

```sh
npx agent-runtime validate ./agent.yaml
npx agent-runtime config validate ./agent-runtime.config.yaml
npx agent-runtime connections inspect ./agent-runtime.config.yaml --format yaml
npx agent-runtime run ./agent.yaml --config ./agent-runtime.config.yaml --store ./.agent-runtime
npx agent-runtime run ./agent.yaml --max-total-tokens 100000 --store ./.agent-runtime
npx agent-runtime resume run_123 --max-total-tokens 150000 --store ./.agent-runtime
npx agent-runtime resume run_123 --limits ./raised-limits.yaml --store ./.agent-runtime
npx agent-runtime restart run_123 --list --store ./.agent-runtime
npx agent-runtime restart run_123 --from review --run-id run_124 --store ./.agent-runtime
npx agent-runtime inspect run_123 --store ./.agent-runtime
npx agent-runtime events ./.agent-runtime/events.jsonl --run run_123 --tail 20
npx agent-runtime examples run variables --stream
npx agent-runtime run ./agent.yaml --store-driver sqlite --store ./.agent-runtime/runs.sqlite
npx agent-runtime serve ./support-chat.agent.yaml --port 8000
npx agent-runtime serve --server-config ./agent-runtime.server.yaml
```

Options accept `--name value` or `--name=value`.

A run that reaches one of its limits, or whose step fails with an error that is
not fatal, is blocked rather than failed; the pretty view prints why. A
runtime module can export `limits` (replacing default run limits) and
`enforcedLimits` (ceilings) for every run.
`--limits` grants higher limits from a JSON or YAML file (for example
`maxTotalTokens: 50000000`) for that attempt and later ones. `inspect` shows
the run, its latest checkpoint (including `ledger.blocked`), and its restart
points. `restart` starts a new run from a completed step of another run: the
last one by default, or the one `--from` names by step path, execution key, or
checkpoint sequence.

`--stream` shows model text on stdout and lifecycle progress on stderr. Use
`--format ndjson` for a machine-readable stream containing event and result
messages, and `--show-reasoning` to opt into reasoning deltas in the pretty
view. The bundled `variables`, `conditions`, and `loops` examples use OpenAI by
default. Use `--config` or `--runtime-module` to change their runtime
configuration.

For a local Gemma 4 model already installed in Ollama:

```sh
npx agent-runtime examples run variables \
  --config ./packages/cli/examples/ollama-gemma4.config.yaml \
  --stream
```

The Ollama configuration uses its OpenAI-compatible endpoint at
`http://127.0.0.1:11434/v1`; no provider API key is required.

## Runtime configuration

The CLI automatically loads `agent-runtime.config.yaml`, `agent-runtime.config.yml`,
or `agent-runtime.config.json` beside the agent manifest.
Use `--config` to select another file. The CLI configures built-in providers,
model profiles, MCP connections, host workspaces, and the run sandbox
(`sandbox.driver: bubblewrap` or `docker`) without a JavaScript runtime
module.

```yaml
version: "1.0"
providers:
  openai:
    driver: openai
  ollama:
    driver: openai-compatible
    baseURL: http://127.0.0.1:11434/v1
models:
  primary:
    provider: openai
    model: gpt-5.6
  local:
    provider: ollama
    model: qwen3:8b
connections:
  documents:
    driver: mcp
    url: https://mcp.example.com
    auth:
      type: bearer
      token:
        env: DOCUMENTS_MCP_TOKEN
    mode: read
    tools: [search, read]
    readTools: [search, read]
```

An explicit manifest reference such as `{ provider: openai, model: gpt-5.6 }`
uses `OPENAI_API_KEY` when no matching provider definition exists. The
manifest's `provider` field selects the provider.

Agent manifests may reference a model profile and bind configured connections:

```yaml
schemaVersion: "1.0"
model:
  ref: primary
connections:
  - ref: documents
    alias: docs
    mode: read
    tools: [search]
steps:
  - id: answer
    type: prompt
    prompt: Search the documents and answer the question.
    tools: [docs__search]
```

Configuration files contain secret references, not secret values. Native
provider drivers use their conventional environment variables by default.
An agent cannot elevate a connection beyond the host-configured mode.

MCP tool descriptions and schemas are supplied by the server and reach the
model. To pin the definitions you reviewed, run
`connections inspect <config> --format yaml`, check the printed tools, and
paste the `toolIntegrity` block into the connection. Discovery then refuses a
changed or unpinned tool before any model sees it (`onFailure: fail`, the
default) or drops only that tool (`onFailure: exclude`). The default JSON
format includes full tool metadata, digests, and `verified`, `mismatch`, or
`unpinned` status. Use `--connection <name>` for one connection and
`--runtime-module` to supply `connectionCredentials` for OAuth connections.

## Local storage and output

Runs persist state beneath `.agent-runtime` and events in
`.agent-runtime/events.jsonl` by default. Override these with `--store`,
`--events`, and `--artifacts`. The literal value `none` disables the event or
artifact adapter. Paths are resolved locally; the CLI does not send state or
events to a service. Its completion summary omits variables,
transcripts, prompts, and model output because they may contain secrets.
The local JSONL sink also omits transient text/reasoning deltas, strips failure
messages, and redacts common credential fields. Custom event sinks receive raw
events and must define their retention and redaction policy.

The default file store is intended for one process. Select
`--store-driver sqlite --store ./runs.sqlite` for a transactional local store
that can safely fence resume attempts across processes. The SQLite driver uses
Node's built-in SQLite API and therefore requires Node.js 22.20.0 or newer.

For a reusable invocation, define an agent run manifest that references an
agent:

```yaml
schemaVersion: "1.0"
agent:
  ref: release.agent.yaml
budget:
  maxTotalTokens: 100000
variables:
  - key: audience
    value: partners
```

```sh
npx agent-runtime run-manifest ./release.run.yaml
```

For an ad hoc run, `--variables ./overrides.json` accepts the override array
directly. Agent Runtime rejects undeclared keys, duplicate keys, dotted override
keys, and values that do not match the declared type.

For an agent that declares conversation messages, `--messages ./turn.json`
supplies the history (an array, or `{ messages, signature }`),
`--messages-scope` binds signatures to a conversation, and
`--messages-out ./next.json` writes the returned history and signature in the
form the next turn reads. The completion summary reports only the message
count and whether the history is signed. Signing keys come from the
configuration's `messages.signing` section:

```sh
npx agent-runtime run ./chat.agent.yaml --config ./agent-runtime.config.yaml \
  --messages ./turn-3.json --messages-scope conversation:42 \
  --messages-out ./turn-3.out.json
```

## Runtime modules

Capabilities that depend on the host are supplied by an optional local ESM
JavaScript module:

```js
export const modelAdapter = {
  generate: async (request) => ({/* ModelResult */}),
};
export const toolAdapter = {
  listTools: async () => [],
  executeTool: async (call) => ({/* ToolResult */}),
};
export const connectionCredentials = {
  getCredential: async (request) => ({/* ConnectionCredentialResult */}),
  invalidateCredential: async (request) => {},
};
export const approvalAdapter = {
  requestApproval: async (request) => ({/* ApprovalResult */}),
};
export const sandboxAdapter = {
  execute: async (request) => ({/* SandboxResult */}),
};
export const subRunAdapter = {
  execute: async (request) => ({/* SubRunResult */}),
};
export const eventSinks = [{ emit(event) {} }];
```

`credentialProvider` is an alias for `connectionCredentials`. The same fields
may be exported as `default`, as `runtime`, or returned from:

```js
export async function createRuntime(context) {
  // context contains manifest, optional runId, and resolved local paths.
  return { model, tools };
}
```

Export a static `runStore`/`store` or a manifest-independent factory so the CLI
can locate a run before loading its persisted manifest during `resume`:

```js
export async function createRunStore(context) {
  // context has runId and resolved store driver/location, but no manifest.
  return mongoRunStore;
}
```

After loading the manifest, the CLI calls `createRuntime(context)` to configure
the remaining adapters.

Use it with `--runtime-module ./runtime.mjs`. Prompt steps require `model`;
named tools require `tools`; approvals require `approvals`; code requires
`sandbox`; and sub-runs require `subRuns`. Missing adapters fail the run.
Runtime modules are trusted local code and can read the process environment.

Direct local `run` commands include a webhook executor for manifests you
trust. The worker command does not include one. A worker host enables webhooks
by supplying a `WebhookStepExecutor` with `authorizeDestination`.

Agent run manifests may select sequential or dependency-safe parallel step
scheduling. Resume uses the latest checkpoint and rejects a completed run or a
manifest/checkpoint mismatch.

`--max-total-tokens` sets the cumulative reported-token limit for a direct run
or replaces the persisted limit during resume. Agent run manifests declare the
same value as `budget.maxTotalTokens`. A resume without a higher effective
limit suspends again before another model call. Budgeted runs are scheduled
sequentially to keep enforcement deterministic.

## Worker command

`agent-runtime worker` reads one versioned invocation from stdin and writes
newline-delimited `ready`, `event`, `result`, or `error` messages to stdout.
Child-process and remote execution adapters launch this command. The worker
uses only host-pinned `--config` and `--runtime-module` files; request-supplied
paths and inline configuration are rejected by default.

## Serve command

`agent-runtime serve` exposes agent manifests as models on an
OpenAI-compatible API (`/v1/models`, `/v1/chat/completions`), so chat front
ends and OpenAI SDKs can run whole agents:

```sh
export AGENT_RUNTIME_API_KEY="a-key-you-choose"
npx agent-runtime serve ./support-chat.agent.yaml --config ./runtime.yaml --port 8000
```

With no arguments, it reads `agent-runtime.server.yaml` (or `.yml`, `.json`)
from the working directory; `--server-config <file>` selects another file.
Manifests that declare `messages` receive the chat as conversation turns;
others receive variables mapped with `--input <variable>=<source>`. Serve
follows the worker's trust rules: webhook steps need an authorizing executor
from the runtime module, and requests never supply configuration. `--check`
validates everything and exits. See
[Serve agents over an OpenAI-compatible API](https://agent-runtime.clearideas.com/serving).
