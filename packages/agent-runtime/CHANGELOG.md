# @clearideas/agent-runtime

## 1.3.0

### Minor Changes

- 18f9407: Add execution summaries and trajectories, structured model warnings, request and tool timing, optional model profile pricing, and OpenTelemetry attributes. Existing inspect JSON and checkpoint formats remain compatible.

### Patch Changes

- Updated dependencies [18f9407]
  - @clearideas/agent-runtime-core@1.3.0
  - @clearideas/agent-runtime-config@1.3.0
  - @clearideas/agent-runtime-model-ai-sdk@1.3.0
  - @clearideas/agent-runtime-step-prompt@1.3.0
  - @clearideas/agent-runtime-step-standard@1.3.0
  - @clearideas/agent-runtime-contracts@1.3.0
  - @clearideas/agent-runtime-condition-jexl@1.3.0
  - @clearideas/agent-runtime-sandbox@1.3.0
  - @clearideas/agent-runtime-step-loop@1.3.0
  - @clearideas/agent-runtime-store-local@1.3.0
  - @clearideas/agent-runtime-execution@1.3.0

## 1.2.2

### Patch Changes

- 653c174: Honor the configured retry budget for prompt and summary requests in TypeScript and Python. The default now allows three attempts instead of up to nine when providers keep returning transient errors. Set `modelRetry.maxAttempts` to `1` to disable these retries. Provider retry hints can extend backoff up to `maxDelayMs`. Standalone adapters keep their retry defaults.

  Update AI SDK to 7.1.15 and support Pydantic AI 2.83, including its updated Cohere message mapping.

- Updated dependencies [653c174]
  - @clearideas/agent-runtime-core@1.2.2
  - @clearideas/agent-runtime-step-prompt@1.2.2
  - @clearideas/agent-runtime-model-ai-sdk@1.2.2
  - @clearideas/agent-runtime-config@1.2.2
  - @clearideas/agent-runtime-condition-jexl@1.2.2
  - @clearideas/agent-runtime-sandbox@1.2.2
  - @clearideas/agent-runtime-step-loop@1.2.2
  - @clearideas/agent-runtime-step-standard@1.2.2
  - @clearideas/agent-runtime-store-local@1.2.2
  - @clearideas/agent-runtime-contracts@1.2.2
  - @clearideas/agent-runtime-execution@1.2.2

## 1.2.1

### Patch Changes

- 1a3ab70: Update the AI SDK provider packages and Python dependencies. Align Python with TypeScript for Cohere billed units and OpenAI reasoning model log probabilities.
- Updated dependencies [1a3ab70]
  - @clearideas/agent-runtime-model-ai-sdk@1.2.1
  - @clearideas/agent-runtime-config@1.2.1
  - @clearideas/agent-runtime-condition-jexl@1.2.1
  - @clearideas/agent-runtime-contracts@1.2.1
  - @clearideas/agent-runtime-core@1.2.1
  - @clearideas/agent-runtime-execution@1.2.1
  - @clearideas/agent-runtime-sandbox@1.2.1
  - @clearideas/agent-runtime-step-loop@1.2.1
  - @clearideas/agent-runtime-step-prompt@1.2.1
  - @clearideas/agent-runtime-step-standard@1.2.1
  - @clearideas/agent-runtime-store-local@1.2.1

## 1.2.0

### Patch Changes

- Updated dependencies [32bfbf7]
  - @clearideas/agent-runtime-config@1.2.0
  - @clearideas/agent-runtime-contracts@1.2.0
  - @clearideas/agent-runtime-core@1.2.0
  - @clearideas/agent-runtime-sandbox@1.2.0
  - @clearideas/agent-runtime-step-prompt@1.2.0
  - @clearideas/agent-runtime-step-standard@1.2.0
  - @clearideas/agent-runtime-condition-jexl@1.2.0
  - @clearideas/agent-runtime-execution@1.2.0
  - @clearideas/agent-runtime-model-ai-sdk@1.2.0
  - @clearideas/agent-runtime-step-loop@1.2.0
  - @clearideas/agent-runtime-store-local@1.2.0

## 1.1.2

### Patch Changes

- Describe Agent Runtime as an embeddable agent harness in the package READMEs
  shown on npm and PyPI. No runtime behavior changes.
- @clearideas/agent-runtime-condition-jexl@1.1.2
  - @clearideas/agent-runtime-contracts@1.1.2
  - @clearideas/agent-runtime-core@1.1.2
  - @clearideas/agent-runtime-execution@1.1.2
  - @clearideas/agent-runtime-model-ai-sdk@1.1.2
  - @clearideas/agent-runtime-config@1.1.2
  - @clearideas/agent-runtime-sandbox@1.1.2
  - @clearideas/agent-runtime-step-loop@1.1.2
  - @clearideas/agent-runtime-step-prompt@1.1.2
  - @clearideas/agent-runtime-step-standard@1.1.2
  - @clearideas/agent-runtime-store-local@1.1.2

## 1.1.1

### Patch Changes

- Update the Showcase Markdown sanitizer and require a patched filelock in the
  Python provider extra. Refresh compatible dependencies across the runtime,
  examples, and test tooling.
- @clearideas/agent-runtime-condition-jexl@1.1.1
  - @clearideas/agent-runtime-contracts@1.1.1
  - @clearideas/agent-runtime-core@1.1.1
  - @clearideas/agent-runtime-execution@1.1.1
  - @clearideas/agent-runtime-model-ai-sdk@1.1.1
  - @clearideas/agent-runtime-config@1.1.1
  - @clearideas/agent-runtime-sandbox@1.1.1
  - @clearideas/agent-runtime-step-loop@1.1.1
  - @clearideas/agent-runtime-step-prompt@1.1.1
  - @clearideas/agent-runtime-step-standard@1.1.1
  - @clearideas/agent-runtime-store-local@1.1.1

## 1.1.0

### Minor Changes

- 927c0d0: Add configurable Luna and Jev decision steps for choice, boolean probability, and rubric scoring. Includes a ticket-routing showcase and guide.

  The TypeScript Decisions adapter pins AI SDK 7.0.189. The language-model adapter keeps its historical SDK compatibility coverage.

### Patch Changes

- @clearideas/agent-runtime-condition-jexl@1.1.0
  - @clearideas/agent-runtime-contracts@1.1.0
  - @clearideas/agent-runtime-core@1.1.0
  - @clearideas/agent-runtime-execution@1.1.0
  - @clearideas/agent-runtime-model-ai-sdk@1.1.0
  - @clearideas/agent-runtime-config@1.1.0
  - @clearideas/agent-runtime-sandbox@1.1.0
  - @clearideas/agent-runtime-step-loop@1.1.0
  - @clearideas/agent-runtime-step-prompt@1.1.0
  - @clearideas/agent-runtime-step-standard@1.1.0
  - @clearideas/agent-runtime-store-local@1.1.0

## 1.0.2

### Patch Changes

- Resolve the patched cross-spawn version in the workspace and standalone Agent Runner for MCP subprocesses. Update the GitHub Actions used for release artifacts, Python setup, and documentation deployment.
- Updated dependencies
  - @clearideas/agent-runtime-config@1.0.2
  - @clearideas/agent-runtime-condition-jexl@1.0.2
  - @clearideas/agent-runtime-contracts@1.0.2
  - @clearideas/agent-runtime-core@1.0.2
  - @clearideas/agent-runtime-execution@1.0.2
  - @clearideas/agent-runtime-model-ai-sdk@1.0.2
  - @clearideas/agent-runtime-sandbox@1.0.2
  - @clearideas/agent-runtime-step-loop@1.0.2
  - @clearideas/agent-runtime-step-prompt@1.0.2
  - @clearideas/agent-runtime-step-standard@1.0.2
  - @clearideas/agent-runtime-store-local@1.0.2

## 1.0.1

### Patch Changes

- Update the AI SDK and provider dependencies. Align the Python and TypeScript runtimes on Cohere document text, cached token counts, and empty streaming tool arguments, and on xAI token-limit finish reasons. Checkpoint contract 1.1 remains compatible.
- Updated dependencies
  - @clearideas/agent-runtime-config@1.0.1
  - @clearideas/agent-runtime-model-ai-sdk@1.0.1
  - @clearideas/agent-runtime-condition-jexl@1.0.1
  - @clearideas/agent-runtime-contracts@1.0.1
  - @clearideas/agent-runtime-core@1.0.1
  - @clearideas/agent-runtime-execution@1.0.1
  - @clearideas/agent-runtime-sandbox@1.0.1
  - @clearideas/agent-runtime-step-loop@1.0.1
  - @clearideas/agent-runtime-step-prompt@1.0.1
  - @clearideas/agent-runtime-step-standard@1.0.1
  - @clearideas/agent-runtime-store-local@1.0.1

## 1.0.0

### Major Changes

- Release Agent Runtime 1.0.0 with a Python implementation of the 1.1 checkpoint
  contract. Both runtimes support durable run limits, blocked runs, restart
  points, workspace commit points, and cross-language resume.

### Patch Changes

- @clearideas/agent-runtime-condition-jexl@1.0.0
  - @clearideas/agent-runtime-contracts@1.0.0
  - @clearideas/agent-runtime-core@1.0.0
  - @clearideas/agent-runtime-execution@1.0.0
  - @clearideas/agent-runtime-model-ai-sdk@1.0.0
  - @clearideas/agent-runtime-config@1.0.0
  - @clearideas/agent-runtime-sandbox@1.0.0
  - @clearideas/agent-runtime-step-loop@1.0.0
  - @clearideas/agent-runtime-step-prompt@1.0.0
  - @clearideas/agent-runtime-step-standard@1.0.0
  - @clearideas/agent-runtime-store-local@1.0.0

## 0.10.0

### Patch Changes

- Updated dependencies [4713bbb]
- Updated dependencies [4713bbb]
  - @clearideas/agent-runtime-core@0.10.0
  - @clearideas/agent-runtime-step-loop@0.10.0
  - @clearideas/agent-runtime-step-prompt@0.10.0
  - @clearideas/agent-runtime-step-standard@0.10.0
  - @clearideas/agent-runtime-sandbox@0.10.0
  - @clearideas/agent-runtime-config@0.10.0
  - @clearideas/agent-runtime-contracts@0.10.0
  - @clearideas/agent-runtime-store-local@0.10.0
  - @clearideas/agent-runtime-execution@0.10.0
  - @clearideas/agent-runtime-condition-jexl@0.10.0
  - @clearideas/agent-runtime-model-ai-sdk@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies
  - @clearideas/agent-runtime-core@0.9.0
  - @clearideas/agent-runtime-store-local@0.9.0
  - @clearideas/agent-runtime-condition-jexl@0.9.0
  - @clearideas/agent-runtime-model-ai-sdk@0.9.0
  - @clearideas/agent-runtime-config@0.9.0
  - @clearideas/agent-runtime-sandbox@0.9.0
  - @clearideas/agent-runtime-step-loop@0.9.0
  - @clearideas/agent-runtime-step-prompt@0.9.0
  - @clearideas/agent-runtime-step-standard@0.9.0
  - @clearideas/agent-runtime-contracts@0.9.0
  - @clearideas/agent-runtime-execution@0.9.0

## 0.8.0

### Minor Changes

- Add conversation messages: continue a chat one run per turn.

  - **Declare.** An agent manifest's top-level `messages` block accepts a
    conversation history from its runs, with `required`, the compaction
    triggers `maxMessages` and `maxBytes`, `requireSignature`, and a history-only
    `context` policy. A manifest without it cannot receive a history, and
    behaves exactly as before.
  - **Supply.** Agent run manifests, `RunRequest`, worker invocations, and the
    CLI (`--messages`) carry `messages` and `messagesSignature`. Histories hold
    `user` and `assistant` messages with text, JSON, image, and file parts;
    system messages, tool history, reasoning, and provider options are rejected.
    `content` may be a string.
  - **Read.** A step's `history` setting (`all`, or `{ last, summary, insert,
media }`) inserts its selection into a prompt step's model input as literal
    turns, never templated, and narrows the step's read-only `messages`
    variable (`all`, `count`, `turn`, `last`, `lastUser`, `summary`,
    `summarized`, `text`), which works
    in templates, conditions, loop sources, sub-run mappings, code steps, and
    tool contexts. A prompt step may be a `systemPrompt` plus `history`. A
    sub-run step with `history` forwards its selection, signed, to the child.
  - **Turns.** A turn is the user's message, or messages, and the reply that
    completes it; turn N ends with the N-th assistant message. Numbers are
    stable when a rejected turn is retried and survive compaction. The
    `messages` variable and `conversationTurns(history)` expose the current
    turn and each message's turn and position; text renderings label messages
    `user (turn N): ...`.
  - **Reply.** Output selection is unchanged. `RunResult.messages` returns the
    history plus the final output as assistant text; completed run records keep
    it.
  - **Compact.** A history over its triggers is compacted once per run, before
    the first step, with the existing context policy and summarizer (new
    summary kind `messages`, `summarizer.prompts.messages`). Compaction keeps
    whole turns and never splits one. The summary is returned in
    `RunResult.messages`, so later turns start from it; its marker records the
    turns and messages it covers, and `messages.markers` lets the manifest word
    the summary heading and pruning note.
    `PromptMessageHistoryCompactor` implements the new `MessageHistoryCompactor`
    port; `createAgentRuntime` and the CLI wire it.
  - **Sign.** `createHmacMessageSigner` signs every returned history with
    HMAC-SHA-256 over RFC 8785 canonical JSON and a host `messagesScope`, and
    verifies signatures on the next turn. Configure keys in the host
    configuration's `messages.signing` section or supply a
    `MessageHistorySigner`.
  - **Media.** Inline media is stored as an artifact before the run is created;
    artifact references need `sha256` and, unless signed or ingested by the
    runtime, host approval through `authorizeArtifact`. `ModelDescription` adds
    `imageInput`; steps that would send images to a model declared without image
    input fail before the run is created. Inserted turns send images and PDFs
    to the model; other files become a text placeholder naming the file.

  Compatibility: a host `ContextSummarizerAdapter` receives history compaction
  requests with `kind: "messages"` and an empty `stepId`. Checkpoints of runs
  that use conversation messages carry a new `messages` field; resume such runs
  on this version or later.

  Lower the supported Node.js minimum to 22.20.0 across all packages and examples.
  Validate the exact minimum in CI, including SQLite persistence and native TypeScript example hosts.

### Patch Changes

- Updated dependencies
  - @clearideas/agent-runtime-contracts@0.8.0
  - @clearideas/agent-runtime-core@0.8.0
  - @clearideas/agent-runtime-execution@0.8.0
  - @clearideas/agent-runtime-step-loop@0.8.0
  - @clearideas/agent-runtime-step-prompt@0.8.0
  - @clearideas/agent-runtime-step-standard@0.8.0
  - @clearideas/agent-runtime-condition-jexl@0.8.0
  - @clearideas/agent-runtime-model-ai-sdk@0.8.0
  - @clearideas/agent-runtime-config@0.8.0
  - @clearideas/agent-runtime-sandbox@0.8.0
  - @clearideas/agent-runtime-store-local@0.8.0

## 0.7.1

### Patch Changes

- Updated dependencies
  - @clearideas/agent-runtime-core@0.7.1
  - @clearideas/agent-runtime-condition-jexl@0.7.1
  - @clearideas/agent-runtime-model-ai-sdk@0.7.1
  - @clearideas/agent-runtime-config@0.7.1
  - @clearideas/agent-runtime-sandbox@0.7.1
  - @clearideas/agent-runtime-step-loop@0.7.1
  - @clearideas/agent-runtime-step-prompt@0.7.1
  - @clearideas/agent-runtime-step-standard@0.7.1
  - @clearideas/agent-runtime-store-local@0.7.1
  - @clearideas/agent-runtime-contracts@0.7.1
  - @clearideas/agent-runtime-execution@0.7.1

## 0.7.0

### Minor Changes

- Add execution policies and context management so runs complete whenever a safe
  mitigation exists.

  - **Context management.** Prompt steps reduce oversized input before a request
    would exceed `limits.maxInputBytes`, `limits.maxMessagesPerPrompt`, a
    configured trigger, the model's input window, or a provider's
    context-overflow error. Oversized interpolated variables in the opening
    prompt, single large tool results, and older tool rounds are pruned or
    summarized (`policies.context.strategy`: `prune`, `summarize`,
    `summarize-or-prune`, or `fail`). A reduction aims for
    `policies.context.reduceTo` × the trigger (default 0.25): it keeps fewer
    recent rounds when that reaches the goal and reduces everything older in one
    pass, so compactions are few and deep. `openingShare` and `toolResultShare`
    size the opening prompt and single tool results.
  - **Summarizer control.** Every summarizer setting is a policy:
    `summaryShare`, `minSummaryBytes`, `maxSummaryBytes`, `chunkBytes`,
    `maxCalls`, `maxPasses`, per-kind `prompts`, and `overflowRetries`. The
    built-in prompts and defaults are exported. A host `ContextSummarizerAdapter`
    sees every summarization request and can observe, change, or replace it, and
    `enforcedPolicies` set limits a manifest cannot override. Summarization splits material larger than
    the summarizer's window into chunks. Reductions are transcript markers, so
    resume rebuilds the same model input without repeating completed summarizer
    calls. Each summarizer response checkpoints usage and partial progress;
    completed tools are checkpointed before their outputs are reduced. Exhausted
    token budgets stop further model dispatch, including after compaction, and
    summarizer chunks fit the full rendered request within the hard input limit.
  - **Execution policies.** A `policies` block on the host
    (`AgentRuntimeDependencies.policies`), the manifest, and any step sets
    `context`, `toolCallLimit`, `modelRetry`, `outputRepair`, and `onError`.
    Retryable model errors are retried with backoff; invalid structured output,
    empty required output, and truncated responses get a repair turn; reaching
    the tool-call limit asks for a final answer without tools; `onError:
continue` records a failed step's error as its output.
  - **Approvals.** `onReject: fail | cancel | complete | continue`.
  - **Run states.** New `interrupted` status for runs stopped by infrastructure,
    and pausing through the run signal (`createRunPauseRequest()`,
    `RunInterruptedError`). `run.suspended` events carry a `kind`.
    `InProcessExecutionEngine` timeouts interrupt runs instead of cancelling them.
    `RunStore.interruptRun` is optional.
  - **Preflight.** Unregistered executors, missing adapters, unparseable
    conditions, and unknown tool names fail before a run is created, with every
    problem reported in one `MANIFEST_PREFLIGHT_FAILED` error.
    `StepExecutor.preflight` and `ConditionEvaluator.validate` are optional hooks.
  - **Tools.** A prompt step executes only the tools it names. Invalid tool calls
    (now marked by the AI SDK adapter) and out-of-scope calls receive one error
    result instead of being run or answered twice. Tools of an unreachable
    optional MCP connection are reported through
    `ToolAdapter.unavailableToolReason`, and the step runs without them.
  - **Models.** `ModelAdapter.describeModel` (implemented from model profile
    capabilities), `ModelRequest.toolChoice`, and summarizer models in host model
    policy. Budgeted runs estimate usage when a provider reports none.

  - **Windows file stores.** `FileRunStore`, `FileArtifactStore`, and local
    directory workspaces retry the transient `EPERM`, `EACCES`, and `EBUSY`
    errors Windows reports while another process (a sync client, antivirus, or
    indexer) briefly holds a file open.

  - **Bubblewrap sandboxes drop all capabilities.** A command started by a host
    running as root (a container, WSL as root, sudo) previously kept root's
    capabilities inside the sandbox, including the override that ignores file
    modes. `BubblewrapSandboxProvider` now passes `--cap-drop ALL`, matching the
    Docker provider.

  Behavior changes: by default an oversized input is pruned instead of failing
  the step, and reaching `maxToolCallsPerIteration` asks for a final answer
  instead of failing. Set `policies.context.strategy: fail` and
  `policies.toolCallLimit: fail` to keep the previous behavior. Manifests that
  name unknown tools or unparseable conditions now fail before the run starts
  rather than when the step is reached.

### Patch Changes

- Updated dependencies
  - @clearideas/agent-runtime-condition-jexl@0.7.0
  - @clearideas/agent-runtime-config@0.7.0
  - @clearideas/agent-runtime-contracts@0.7.0
  - @clearideas/agent-runtime-core@0.7.0
  - @clearideas/agent-runtime-execution@0.7.0
  - @clearideas/agent-runtime-model-ai-sdk@0.7.0
  - @clearideas/agent-runtime-sandbox@0.7.0
  - @clearideas/agent-runtime-step-loop@0.7.0
  - @clearideas/agent-runtime-step-prompt@0.7.0
  - @clearideas/agent-runtime-step-standard@0.7.0
  - @clearideas/agent-runtime-store-local@0.7.0

## 0.6.3

### Patch Changes

- Updated dependencies
  - @clearideas/agent-runtime-config@0.6.3
  - @clearideas/agent-runtime-model-ai-sdk@0.6.3
  - @clearideas/agent-runtime-condition-jexl@0.6.3
  - @clearideas/agent-runtime-contracts@0.6.3
  - @clearideas/agent-runtime-core@0.6.3
  - @clearideas/agent-runtime-execution@0.6.3
  - @clearideas/agent-runtime-sandbox@0.6.3
  - @clearideas/agent-runtime-step-loop@0.6.3
  - @clearideas/agent-runtime-step-prompt@0.6.3
  - @clearideas/agent-runtime-step-standard@0.6.3
  - @clearideas/agent-runtime-store-local@0.6.3

## 0.6.2

### Patch Changes

- Normalize model-supplied workspace tool paths, accepting Windows separators, root-relative and dotted spellings, repeated/trailing separators, and root listing aliases. Preserve canonical safety checks, input globs, and underscore-prefixed filenames; align the tool schema and improve path diagnostics.

- Updated dependencies [9b5fca1]
  - @clearideas/agent-runtime-model-ai-sdk@0.6.2
  - @clearideas/agent-runtime-step-prompt@0.6.2
  - @clearideas/agent-runtime-step-standard@0.6.2
  - @clearideas/agent-runtime-config@0.6.2
  - @clearideas/agent-runtime-condition-jexl@0.6.2
  - @clearideas/agent-runtime-contracts@0.6.2
  - @clearideas/agent-runtime-core@0.6.2
  - @clearideas/agent-runtime-execution@0.6.2
  - @clearideas/agent-runtime-sandbox@0.6.2
  - @clearideas/agent-runtime-step-loop@0.6.2
  - @clearideas/agent-runtime-store-local@0.6.2

## 0.6.1

### Patch Changes

- f944e14: Default local and configured host workspaces to staging; raw native read-only directory attachment now requires explicit `attach: auto`. Document the full-directory access granted by attachment and the fail-closed behavior of staging limits. Continue prompt steps when named MCP tools are explicitly excluded by integrity policy, while retaining errors for other unavailable tools. Render approval prompts with the same variable interpolation as prompt steps without placing rendered content in lifecycle events.
- Updated dependencies [184aede]
- Updated dependencies [743cc1e]
- Updated dependencies [f944e14]
  - @clearideas/agent-runtime-model-ai-sdk@0.6.1
  - @clearideas/agent-runtime-core@0.6.1
  - @clearideas/agent-runtime-sandbox@0.6.1
  - @clearideas/agent-runtime-contracts@0.6.1
  - @clearideas/agent-runtime-step-prompt@0.6.1
  - @clearideas/agent-runtime-store-local@0.6.1
  - @clearideas/agent-runtime-step-standard@0.6.1
  - @clearideas/agent-runtime-config@0.6.1
  - @clearideas/agent-runtime-condition-jexl@0.6.1
  - @clearideas/agent-runtime-step-loop@0.6.1
  - @clearideas/agent-runtime-execution@0.6.1

## 0.6.0

### Minor Changes

- 7a9b18c: Add host-defined workspaces and the run sandbox. A manifest binds a workspace
  (a code base, document store, or scratch area declared in the `workspaces`
  configuration section) by reference and may only narrow its mode and tools.
  Every model operation on a workspace executes as one command inside an
  isolated per-run sandbox declared by the new `sandbox` configuration section:
  built-in `list_files`, `read_file`, `search_files`, `write_file`, and
  `delete_file` operations served by a bundled helper, host-allowlisted
  `commands`, and an opt-in `shell`. Commands are admitted by the host policy,
  vetoable through `authorizeCommand`, reported through `workspace.bound` and
  `sandbox.*` events, recorded as `SandboxCommandRecord` in the transcript, and
  budgeted per run. Read-write mounts sync back through `WorkspaceStore` after
  each command; the agent process never interprets workspace content. Code steps
  may execute in the run sandbox with `workspaces` or `sandbox: run`. The sandbox
  package gains `ProviderRunSandbox`, the command policy engine,
  `BubblewrapSandboxProvider` (Linux isolation without a container daemon),
  Docker read-only attachments, labels, and tmpfs sizing, and a test-only
  `HostProcessTestProvider` under `./testing`. Inline worker configuration
  cannot define workspaces or a sandbox.

### Patch Changes

- Updated dependencies [c9a2886]
- Updated dependencies [ec1209b]
- Updated dependencies [7a9b18c]
  - @clearideas/agent-runtime-config@0.6.0
  - @clearideas/agent-runtime-contracts@0.6.0
  - @clearideas/agent-runtime-core@0.6.0
  - @clearideas/agent-runtime-store-local@0.6.0
  - @clearideas/agent-runtime-sandbox@0.6.0
  - @clearideas/agent-runtime-step-prompt@0.6.0
  - @clearideas/agent-runtime-step-standard@0.6.0
  - @clearideas/agent-runtime-condition-jexl@0.6.0
  - @clearideas/agent-runtime-execution@0.6.0
  - @clearideas/agent-runtime-model-ai-sdk@0.6.0
  - @clearideas/agent-runtime-step-loop@0.6.0

## 0.5.0

### Minor Changes

- 4196b3a: Add validated defineAgent and createAgentRuntime helpers for standard TypeScript
  composition, with adapter overrides and explicit persistence ownership.

  Preserve classified adapter error codes, retryability, and recovery hints. Use
  the actual package version in checkpoints. Existing contract-1.0 checkpoints
  remain readable when the manifest fingerprint matches.

  Warn when CLI event logging fails, show suspension and webhook retry progress,
  and close CLI-owned SQLite stores. Runtime modules may export an awaited
  shutdown hook; cleanup failures do not replace the execution error.

  Add three executable example patterns and clean consumer-install checks for
  packed API, TypeScript declarations, and CLI. Restore generated changelogs and
  GitHub release notes.

### Patch Changes

- Updated dependencies [4196b3a]
  - @clearideas/agent-runtime-core@0.5.0
  - @clearideas/agent-runtime-condition-jexl@0.5.0
  - @clearideas/agent-runtime-model-ai-sdk@0.5.0
  - @clearideas/agent-runtime-config@0.5.0
  - @clearideas/agent-runtime-step-loop@0.5.0
  - @clearideas/agent-runtime-step-prompt@0.5.0
  - @clearideas/agent-runtime-step-standard@0.5.0
  - @clearideas/agent-runtime-store-local@0.5.0
  - @clearideas/agent-runtime-contracts@0.5.0
  - @clearideas/agent-runtime-execution@0.5.0
