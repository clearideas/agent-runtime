---
title: Sandboxes and artifacts
description: Execute code and generate bounded artifacts through interchangeable sandbox providers.
---

# Sandboxes and artifacts

Execution engines run an entire agent. Sandbox providers isolate individual
code and artifact-generation operations.

## Code steps

`ProviderSandboxAdapter` stages files, starts a sandbox, executes the requested
command, collects outputs, and terminates the sandbox. Its default Python
profile:

- stages source at `/workspace/main.py`;
- stages variables at `/workspace/variables.json`;
- exposes `AGENT_VARIABLES_FILE` and `AGENT_OUTPUT_DIRECTORY`;
- collects bounded files beneath `/workspace/output`;
- terminates the sandbox in `finally`.

Example local composition:

```ts
const provider = new DockerSandboxProvider({
  allowedImages: ["python:3.12-slim"],
});
const sandbox = new ProviderSandboxAdapter({
  provider,
  artifacts: new FileArtifactStore("./artifacts"),
  allowedEnvironment: ["SAFE_PUBLIC_SETTING"],
  memoryMb: 512,
  cpuCount: 1,
  processLimit: 64,
  maximumOutputFiles: 20,
  maximumOutputBytes: 25 * 1024 * 1024,
});
```

`DockerSandboxProvider` enforces no network, a read-only root filesystem, an
isolated `/workspace` tmpfs, image allowlisting, and resource limits.
`BubblewrapSandboxProvider` provides equivalent isolation on Linux without a
container daemon through user, PID, IPC, UTS, cgroup, and network namespaces,
dropped capabilities, and `prlimit` resource limits.

## The run sandbox

Workspace-bound runs use one sandbox per run attempt instead of one per
operation. `ProviderRunSandbox` opens it on the first step that needs it,
stages bound workspaces, executes every workspace command under the host
command policy, syncs read-write mounts back after each command, and
terminates it when the run ends or suspends. A code step that lists
`workspaces` executes inside it. See
[Workspaces and the run sandbox](./workspaces.md).

## Sandbox MCP

In TypeScript and Python, a host and an agent can opt a connection into
`sandbox` exposure. The run sandbox makes the step's authorized read tools
available at `/workspace/mcp/<alias>/tools/<tool>`. The tools accept JSON
arguments and return JSON on stdout, so commands can retain raw data locally
and publish summaries or artifacts. The host keeps the connection credentials
and authorizes each request. Existing manifests default to model MCP.
[Connection and manifest examples](./connections-and-tools.md#mcp-commands-in-a-run-sandbox).

| Run sandbox provider | Sandbox MCP support                                                                 |
| -------------------- | ----------------------------------------------------------------------------------- |
| Docker               | Built in. Use an image with `python3` and `/bin/sh`.                                |
| Bubblewrap           | Built in on Linux. Make `python3` and `/bin/sh` available through the system binds. |
| Modal                | Supply a `ModalSandboxGateway` that implements a command relay.                     |
| Other host providers | Supply a `SandboxProvider` that implements `openMcpRelay`.                          |

Docker and Bubblewrap reuse the transport within a run and revoke the grant
when each command finishes. Their catalogs and Unix socket mounts are
provider-controlled. Both runtimes use the same manifest fields, command
paths, JSON protocol, and host authorization rules.

## Other sandbox providers

Implement `SandboxProvider` for another service:

```ts
interface SandboxProvider {
  create(spec): Promise<SandboxHandle>;
  putFiles(handle, files): Promise<void>;
  execute(handle, command): AsyncIterable<SandboxProcessEvent>;
  listFiles(handle, directory): Promise<SandboxFileInfo[]>;
  readFile(handle, path): Promise<Uint8Array>;
  terminate(handle): Promise<void>;
}
```

Packaged and application-provided sandbox adapters implement the same
lifecycle. See the [adapter catalog](./adapters.md) for included
implementations.

The optional `openMcpRelay` extension (`open_mcp_relay` in Python) receives the command's selected tools,
abort signal, and concurrent call limit. When `SandboxSpec.mcpCatalog` is
true, a relay-capable provider reserves the catalog mount. For an authorized
command, project only the supplied executables, forward JSON requests to the
runtime callback, and return a `SandboxMcpRelay` with the command's socket and
optional token. Revoke access and clear the projections on `close()`. A reused
transport needs a fresh token per command. Bound requests and responses and
keep the provider's network and workspace policies in force.

## Artifact generation

`ArtifactGenerator` accepts a `SandboxProvider`. It stages inputs and
runtime files, invokes a generator in a fixed workspace, collects bounded
outputs, validates formats, and terminates the sandbox.

The included OpenXML validator can verify `.docx`, `.xlsx`, and `.pptx`
containers. The host application provides domain-specific validation, malware
scanning, content policy, storage, and signed download URLs.

## Security requirements

- Allowlist images and runtime profiles.
- Default network to `none`; implement restricted egress outside the manifest.
- Never copy the host environment wholesale.
- Allowlist environment variable names and treat values as secrets.
- Normalize every staged and collected path beneath `/workspace`.
- Bound time, memory, CPU, processes, stdout, stderr, file count, and bytes.
- Terminate on success, failure, timeout, and cancellation.
- Verify artifact hashes after crossing provider or storage boundaries.
