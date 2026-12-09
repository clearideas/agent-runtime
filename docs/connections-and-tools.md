---
title: Connections and tools
description: Connect agents to MCP servers and application-native tools without placing credentials in manifests.
---

# Connections and tools

## MCP connections

Connections are defined by the host and bound by the agent. Agent Runtime
supports MCP over Streamable HTTP.

Host configuration:

```yaml
version: "1.0"
connections:
  documents:
    driver: mcp
    transport: streamable-http
    url:
      env: DOCUMENTS_MCP_URL
    auth:
      type: bearer
      token:
        env: DOCUMENTS_MCP_TOKEN
    headers:
      X-Workspace:
        env: DOCUMENTS_WORKSPACE
    mode: read
    tools: [search, read]
    readTools: [search, read]
    required: true
    connectTimeoutMs: 10000
    toolTimeoutMs: 30000
```

Agent manifest:

```yaml
connections:
  - ref: documents
    alias: docs
    mode: read
    tools: [search]

steps:
  - id: answer
    type: prompt
    prompt: Find the answer in the connected documents.
    tools: [docs__search]
```

Tool names are prefixed with `<alias>__` to prevent collisions. The agent may
narrow the configured tool list or request a less privileged mode. It cannot
add tools or elevate `read` to `read_write`.

`tools` is the host's complete allowlist. `readTools` is the subset the host
has classified as read-only. Server annotations are displayed as metadata but
are never used as authorization because they are supplied by the MCP server.
Use `read_write` only when the host has separately authorized those actions.
Tool descriptions and schemas are also server-supplied; see
[verifying MCP tool metadata](#verifying-mcp-tool-metadata) to pin the
definitions a host approved. Discovery follows `tools/list` pagination.

The default MCP transport rejects HTTP redirects. Supply a policy-enforcing
`fetch` implementation only when redirects or private-network destinations are
required. Hosted applications can also provide `authorizeConnection` and
`authorizeTool` callbacks to bind connections and calls to the current
identity, tenant, and run.

Optional connections use `required: false` on the manifest binding. Required
bindings fail runtime validation when the host has not configured them. When
an optional connection is configured but unreachable during discovery, a
prompt step that names its tools runs without them: the model is told which
tools are unavailable and why, and a `TOOLS_UNAVAILABLE` diagnostic is
emitted. Tools from a required connection that cannot be reached fail the run
before it starts.

## MCP commands in a run sandbox

Set `expose` on a host connection and the agent binding to choose where tools
can run. Both default to `[model]` for existing agents. A binding may select a
subset of the host's allowed surfaces. For example, a host can allow both
surfaces and an agent can use only the sandbox:

```yaml
# Runtime config
version: "1.0"
connections:
  documents:
    driver: mcp
    url: { env: DOCUMENTS_MCP_URL }
    auth:
      type: bearer
      token: { env: DOCUMENTS_MCP_TOKEN }
    mode: read
    expose: [model, sandbox]
    tools: [search, read]
    readTools: [search, read]
workspaces:
  scratch:
    driver: local
    root: ./scratch
    mode: read_write
sandbox:
  driver: docker
  image: python:3.12-slim
  shell: { enabled: true, modes: [read_write] }
  mcp: { maxCallsPerCommand: 64 }
```

```yaml
# Agent manifest
schemaVersion: "1.0"
connections:
  - ref: documents
    alias: docs
    expose: [sandbox]
workspaces:
  - ref: scratch
    tools: [shell]
steps:
  - id: answer
    type: prompt
    prompt: Find release notes using the connected documents.
    tools: [docs__search, scratch__shell]
```

The prompt step's `tools` list sets its MCP scope. With `[sandbox]`, model
requests receive the shell tool and guidance to inspect the input and result
schemas with `--help` before calling an unfamiliar tool. With
`[model, sandbox]`, the selected MCP tools are also registered as model tools.
A code step selects its sandbox catalog with `sandbox: run` and, for example,
`mcpTools: [docs__search]`.

Inside an authorized shell command or code step, run:

```sh
ls /workspace/mcp/docs/tools
/workspace/mcp/docs/tools/search --help
/workspace/mcp/docs/tools/search --args '{"query":"release notes"}' > results.json
```

Each selected tool has its own executable path under
`/workspace/mcp/<connection-alias>/tools/<tool-name>`. The provider mounts that
directory read-only. Its entries appear for the authorized command and are
removed when the command ends. The runtime gives names that cannot be used as
a safe path segment a stable hashed filename. List the directory to discover
the available tools. `--help` returns the tool name, description, input schema,
and the output schema when the server declares one. The output schema describes
`structuredContent` inside the full MCP result. If a tool has no output schema,
inspect one result before assuming its fields. Unstructured results use `content`.
`--stdin` accepts JSON arguments from standard input. A successful call writes
the MCP result object to stdout. A failed call writes an error to stderr and
returns a nonzero exit status. Ordinary redirection and subprocess APIs let
code keep raw results in the sandbox and print only the data the model needs.

The TypeScript and Python runtimes include relays for Docker and Linux Bubblewrap. Docker
requires Python 3 in the image. Bubblewrap uses the host’s Python 3 with the
system binds needed to run it inside each command. Modal and other host
providers can opt in with a compatible relay. Both built-in providers keep
networking disabled. The host maintains the MCP connection and credentials.
The relay admits only the selected read tools and uses the same metadata
verification and authorization hooks as model calls. The hook receives
`exposure: "sandbox"` for sandbox calls.
[Provider support and requirements](./sandboxes-and-artifacts.md#sandbox-mcp).

The host can set `sandbox.mcp.maxCallsPerCommand` from 1 to 1024, defaulting to 64. The existing command, duration, output, and run limits still apply. The
relay bounds a request at 128 KiB and a response at 8 MiB. It records each
admitted call in `sandbox.mcp.started` and `sandbox.mcp.completed` events with
its run, step, command, tool and status. The tool or step result also stores
the call IDs, names and statuses in the command record. The start event carries
the arguments, so hosts should handle the event with the same care as tool
inputs. Results stay in the sandbox unless the command prints or exports them.

Docker and Bubblewrap reuse one MCP relay per run sandbox. The runtime projects
the selected tools and issues a command token when an authorized command
starts. The relay checks that token and the selected MCP scope on each call.
Ending a command revokes its token and removes its projected tools. Commands
in a run share the sandbox process and filesystem boundary, so host policy
should treat code in the same run as co-resident. Read/write MCP bindings
remain available through model exposure.

Python programs can import the bundled client from the read-only MCP mount.
The client uses the same command scope as the executables and returns parsed
MCP results in the current Python process. `list_tools()` returns dictionaries
with `connection` and `tool` keys. Pass a selected entry to `describe(**entry)`
to get the same schemas as `--help`.

```python
import sys

sys.path.insert(0, "/workspace/mcp")
from mcp_client import call, describe, list_tools

tools = list_tools()
schema = describe("docs", "search")
result = call("docs", "search", {"query": "release notes"})
```

## Concurrent MCP reads

Set a connection's `maxConcurrentReads` to let the prompt executor overlap
independent reads from one model response. Eligible tools are in the host's
`readTools` list and have no conflicting read-only or destructive hint. The
executor groups consecutive eligible calls, retains model-request order in
the transcript, and checkpoints results with their original idempotency keys.
Writes, workspace commands, and calls from adapters without read concurrency
support form serial boundaries.

Set `sandbox.mcp.maxConcurrentCalls` for the sandbox relay to overlap requests
from the same sandbox command. The command can start independent lookups
from concurrent subprocesses and wait for their results. The limit also
applies to discovery requests. The existing `maxCallsPerCommand` still
bounds the total number of tool calls.

Both settings accept 1–16 and default to 1. For example, on a host with a
`documents` connection and a supported run sandbox, add these fields to the existing
configuration:

```yaml
connections:
  documents:
    maxConcurrentReads: 4
sandbox:
  mcp:
    maxConcurrentCalls: 4
```

## Verifying MCP tool metadata

An MCP server supplies each tool's name, description, and input schema. Agent
Runtime forwards the description and schema to the model as part of the tool
definition, so a compromised or malicious server can use them to inject
instructions. Discovery also runs before every prompt step that names a
connection tool, so a server may present benign metadata when the connection
is created and different metadata later.

`toolIntegrity` pins the metadata the host approved. At discovery, Agent
Runtime computes a digest for every tool the connection exposes and compares it
with the pinned value before the definition reaches a model or sandbox catalog.

<<< ../examples/manifests/documents.config.yaml

The original `sha256:` digest covers `name`, `title`, `description`,
`inputSchema`, and `annotations`. The `sha256v2:` digest also covers
`outputSchema`. Digests sort keys recursively, treat empty and absent
top-level fields alike, and preserve nested `null` values and array order.
Both versions ignore `_meta`. Existing `sha256:` pins still authorize the tool
and its input schema. To expose a pinned tool's output schema in the sandbox,
review the schema and replace the pin with the `sha256v2:` digest from
`connections inspect`. For unpinned connections, declared output schemas
are available in sandbox discovery.

Print the block for a configured connection after reviewing the discovered
tools:

```sh
agent-runtime connections inspect ./agent-runtime.config.yaml --format yaml
```

The JSON format (default) includes each tool's full metadata, digest, whether
it is in the host allowlist, and, when the connection already defines
`toolIntegrity`, whether it is `verified`, `mismatch`, or `unpinned`. Supply
`--runtime-module` when an OAuth connection needs `connectionCredentials`.

Rules:

- When a connection has no `toolIntegrity`, behavior is unchanged: nothing is
  verified.
- When it does, every exposed tool must have a
  matching digest. A changed definition is a `mismatch`; an exposed tool with
  no digest is `unpinned`. Tools outside the agent binding's narrowed list are
  not checked, so a host can pin only the tools agents use.
- `onFailure: fail` (default) throws `McpToolIntegrityError` from discovery.
  This fails the run even for optional connections, unlike other discovery
  errors.
- `onFailure: exclude` drops only the failing tool and continues. Prompt steps
  omit tools explicitly excluded by this policy, even when named in `step.tools`.
  Other missing tool names still fail with `Tool <name> is not available`.
- `digests` may only name tools present in `tools`; configuration validation
  rejects other keys.

Host applications that keep their own record of approved definitions can
verify in code instead of, or in addition to, configuration:

```ts
import {
  composeRuntime,
  discoverMcpConnectionTools,
} from "@clearideas/agent-runtime";

// When the connection is created: discover, review, and store.
const discovered = await discoverMcpConnectionTools(config, "documents");
await approvals.save(
  discovered.filter((tool) => tool.allowed),
  // each entry carries name, description, inputSchema, and digest
);

// At run time: reject anything that was not approved.
const runtime = composeRuntime(
  manifest,
  config,
  {},
  {
    toolOptions: {
      async verifyToolMetadata({ connection, tool, digest }) {
        const approved = await approvals.digest(connection, tool.name);
        if (approved !== digest)
          throw new Error(`Tool ${tool.name} changed since approval.`);
      },
    },
  },
);
```

`verifyToolMetadata` runs for every exposed tool after the configured digest
check and receives the runtime-computed `digest` and, when pinned, the
`expectedDigest`. Throwing rejects the tool and fails discovery with
`McpToolIntegrityError` (`reason: "rejected"`, original error in `cause`).
Discovery repeats before each prompt step that names a connection tool, so
the callback should be inexpensive; comparing against a cached digest per
connection and tool is sufficient.

The error exposes `connectionRef`, `toolName`, `reason`, `expectedDigest`,
`actualDigest`, and the discovered `tool` so a host can show what changed
before the connection is approved again. Tool results remain untrusted content; metadata
verification does not validate what a tool returns.

### What to store when a connection is approved

A digest is one-way: it proves that a definition matches what was approved,
but the definition cannot be recovered from it. Store both forms, in different
places:

| Store                                                                            | Where                                                | Purpose                                                                                                    |
| -------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Digest                                                                           | `toolIntegrity.digests` in the runtime configuration | What the runtime compares. Compact, free of server content, safe to commit.                                |
| Verbatim metadata (`name`, `title`, `description`, `inputSchema`, `annotations`) | The host's own connection record                     | Displaying the approved definitions, diffing against `McpToolIntegrityError.tool`, and re-deriving digests |

`discoverMcpConnectionTools` returns both for every tool. A host that keeps
only digests can respond to a mismatch only by having the connection
reviewed and approved again.

The digest format is a published contract: `sha256:` identifies both the hash
and the canonicalization rules above, and Agent Runtime will not change those
rules for that prefix. If a future release must cover additional fields, it
will introduce a new prefix (for example `sha256v2:`) and continue to verify
existing `sha256:` pins, so an upgrade never invalidates approved connections.
A host that stored verbatim metadata can then compute new-format digests with
`computeMcpToolDigest` without a new review; a host that stored only
digests must have its connections approved again.

## MCP authentication

An MCP connection accepts four authentication modes.

### No authentication

```yaml
auth:
  type: none
```

### Bearer token

```yaml
auth:
  type: bearer
  token:
    env: DOCUMENTS_MCP_TOKEN
```

Agent Runtime resolves the token from the environment and sends it in the
`Authorization` header.

### OAuth

```yaml
auth:
  type: oauth
  profile: customer-documents
```

OAuth connections use `ConnectionCredentialProvider`. The provider returns
request headers for the connection:

```ts
interface ConnectionCredentialProvider {
  getCredential(
    request: ConnectionCredentialRequest,
  ): Promise<ConnectionCredentialResult>;

  invalidateCredential?(
    request: ConnectionCredentialRequest & {
      reason: "expired" | "unauthorized";
    },
  ): Promise<void>;
}
```

Export the provider from a CLI runtime module:

```js
export const connectionCredentials = {
  async getCredential(request) {
    const credential = await credentialStore.get({
      profile: request.credentialProfile,
      forceRefresh: request.forceRefresh === true,
    });
    if (!credential) return { status: "authorization_required" };
    return {
      status: "ready",
      headers: { Authorization: `Bearer ${credential.accessToken}` },
      expiresAt: credential.expiresAt,
    };
  },

  async invalidateCredential(request) {
    await credentialStore.invalidate(request.credentialProfile);
  },
};
```

The provider may return:

| Status                   | Result                                      |
| ------------------------ | ------------------------------------------- |
| `ready`                  | request headers and an optional expiry time |
| `authorization_required` | the connection requires interactive consent |
| `unavailable`            | credentials cannot be supplied              |

On an unauthorized MCP response, Agent Runtime invalidates the credential,
requests it again with `forceRefresh: true`, and retries the connection once.
An authorization-required result produces
`connection_authorization_required`.

The host application performs consent, callback handling, encrypted token
storage, refresh, rotation, and revocation. Agent manifests contain only the
connection reference.

### Client credentials

```yaml
auth:
  type: client_credentials
  clientId:
    env: DOCUMENTS_MCP_CLIENT_ID
  clientSecret:
    env: DOCUMENTS_MCP_CLIENT_SECRET
  scopes: [documents.read]
```

Agent Runtime uses the MCP SDK client-credentials provider for token discovery,
acquisition, and refresh. Client identifiers and secrets must use environment
references.

## Workspace tools

Workspaces expose host-owned file collections through an in-process MCP server
that relays every call into an isolated per-run sandbox. They use the same
alias-prefixed tool names, the same read/read_write narrowing rules, and the
same authorization hooks as remote connections. See
[Workspaces and the run sandbox](./workspaces.md).

## Application tools

Application-native tools implement `ToolAdapter`:

```ts
interface ToolAdapter {
  listTools(): Promise<AgentTool[]>;
  isToolExcluded?(name: string): boolean;
  executeTool(
    call: ToolCall,
    context: ToolExecutionContext,
  ): Promise<ToolResult>;
}
```

A wrapper around another `ToolAdapter` must preserve its exclusion behavior.
Forward `isToolExcluded` as well as discovery and execution, keeping the inner
adapter as the method receiver:

```ts
isToolExcluded(name: string): boolean {
  return this.inner.isToolExcluded?.(name) === true;
}
```

This distinguishes tools explicitly removed by host policy from misspelled or
unavailable tools. Without forwarding, a prompt step naming an excluded tool
fails with `Tool <name> is not available`. Adapters that never exclude tools
can omit the method. See the showcase's `ObservedToolAdapter` for a wrapper
that preserves this behavior.

Example runtime module:

```js
const tools = [
  {
    name: "lookup_status",
    description: "Look up a shipment status.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["trackingNumber"],
      properties: {
        trackingNumber: { type: "string" },
      },
    },
  },
];

export const toolAdapter = {
  async listTools() {
    return tools;
  },
  async executeTool(call, context) {
    if (call.name !== "lookup_status") {
      return {
        callId: call.id,
        name: call.name,
        error: { code: "UNKNOWN_TOOL", message: "Tool is not available." },
      };
    }
    const output = await lookupAuthorizedShipment(
      call.input.trackingNumber,
      context.idempotencyKey,
      context.signal,
    );
    return { callId: call.id, name: call.name, output };
  },
};
```

Load the runtime module with:

```sh
agent-runtime run ./agent.yaml --runtime-module ./runtime.mjs --stream
```

Runtime modules are trusted application code and can access the process
environment.

## Ordering and limits

Tool calls execute sequentially in model order. Set
`limits.maxToolCallsPerIteration` to bound the total tool calls in one prompt
step execution, across all model/tool turns and checkpoint resumes. Despite
its historical name, the counter does not reset after each model response.
For example, a limit of 3 allows three calls in total, including three
responses requesting one call each. A loop starts a fresh allowance each
time it executes the prompt step.

Before invocation, Agent Runtime checkpoints the tool intent and supplies a
stable `context.idempotencyKey`. It reuses that key if recovery repeats the
logical call, then checkpoints the returned result. Side-effecting application
adapters must pass the key to an atomic deduplication mechanism in the target
system. Configured MCP adapters forward it as
`_meta["agent-runtime/idempotency-key"]`; the MCP server must honor that value.

A prompt step executes only the tools it names in `tools`. A model request for
any other tool, even one the adapter exposes to another step, and a call the
model adapter marks invalid (the AI SDK adapter marks calls to unknown tool
names), are answered with a `tool_not_allowed` or `tool_call_invalid` error
result instead of being run. Each call receives exactly one result.

When the step reaches `limits.maxToolCallsPerIteration`, the default
`toolCallLimit: finalize` policy asks the model for a final answer without
tools instead of failing the step. See
[Execution policies](./execution-policies.md#tool-calls).

A single tool result larger than the step's context budget is clipped or
summarized for the model; the full result remains in the transcript. See
[Context management](./context-management.md#tool-results).

The tool adapter is also responsible for authorization, input validation
beyond the declared schema, timeouts for non-MCP tools, rate limits, and
redaction. Return errors as `ToolResult.error` when the model may recover;
throw when the entire step must fail.

## Events

Tool activity produces:

- `model.tool.requested`
- `model.tool.started`
- `model.tool.completed`

Lifecycle events exclude tool arguments and results. Tool values remain in the
durable transcript and follow the configured store's data policy.
