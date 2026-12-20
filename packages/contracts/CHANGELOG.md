# @clearideas/agent-runtime-contracts

## 1.3.0

### Minor Changes

- 18f9407: Add execution summaries and trajectories, structured model warnings, request and tool timing, optional model profile pricing, and OpenTelemetry attributes. Existing inspect JSON and checkpoint formats remain compatible.

## 1.2.2

No changes in this release.

## 1.2.1

No changes in this release.

## 1.2.0

### Minor Changes

- 32bfbf7: Add contract-controlled model and sandbox MCP exposure in TypeScript and Python. Authorized Docker and Bubblewrap sandbox commands can discover read-only MCP tools as executable files, call them with JSON arguments, and process their results locally using the host-managed connection. Modal gateways can opt in through an optional command relay hook. Existing manifests default to model exposure.

  Hosts can opt into bounded parallel reads across model-requested tools and concurrent calls through the sandbox relay.

  Docker and Bubblewrap reuse one relay per run with a separate grant for each command. The bundled Python client lets scripts call the same read-only MCP tools in process. OpenAI-compatible provider profiles can select the assistant reasoning history field used by Cerebras.

## 1.1.2

No changes in this release.

## 1.1.1

No changes in this release.

## 1.1.0

No changes in this release.

## 1.0.2

No changes in this release.

## 1.0.1

No changes in this release.

## 1.0.0

No changes in this release.

## 0.10.0

### Minor Changes

- 4713bbb: Run limits, blocked runs, manifest changes on resume, step commit points, and
  restarts from a step.

  **Behavior changes** (see "Upgrading to 0.10" in the production guide)

  - **Failures pause.** A step failure that `onError` does not handle now blocks
    the run (`suspended`, kind `awaiting-host`, reason `blocked`) instead of
    failing it, unless the error is fatal: manifest or message validation, a
    changed completed step, a rejected approval, a tool-integrity violation, or
    a `RunFatalError`. `run()` rejects with a `RunSuspendedError` whose `cause`
    is the original error. `policies.onFailure: fail` restores failing.
    `agent-runtime serve` reports errors as before.
  - **Every run has limits.** `DEFAULT_RUN_LIMITS`: 25M tokens, 24 h active
    time, 4 h per step execution, 100 recoveries, 10 recoveries without
    progress, 500 model turns per prompt step, 10,000 loop iterations, 10,000
    artifacts / 10 GiB, 64 MiB per checkpoint. A step execution is a top-level
    step or one loop iteration's child; a recovery is a resume after a failure,
    interruption, takeover, or error block. Reaching a limit blocks the run
    until a higher limit is granted with `RunRequest.limits` (`--limits` in the
    CLI) or in the manifest. Hosts replace defaults with `limits` and cap them
    with `enforcedLimits`, in code, in CLI and `serve` runtime modules, or per
    `serve` model. `maxStepTokens` and `maxEstimatedCost` have no default.
  - **Sandbox budgets pause.** Exhausting the run sandbox's command or seconds
    budget blocks the run instead of returning a `sandbox_budget_exhausted`
    tool error. Defaults are higher: 2,000 commands and 4 hours per run,
    5 min / 1 h command timeouts, 500 output files / 500 MiB per command. A
    manifest may set lower values with `limits.sandbox`.
  - **Interrupted commands are not replayed.** A workspace shell or configured
    command that was running when an attempt stopped is reported to the model
    as `tool_call_interrupted` on resume instead of executed again
    (`ToolAdapter.replaySafe`). An interrupted code step in the run sandbox
    blocks the run once with `STEP_INTERRUPTED_IN_DOUBT`, then runs again.
  - **Manifest changes on resume.** A resume now accepts a manifest whose
    limits, policies, descriptions, default model, or steps not yet reached
    changed; a changed in-progress step runs again from its start. A changed
    completed step is refused with code `MANIFEST_CHANGED` (the message still
    begins "Manifest does not match checkpoint"). Stores save the supplied
    manifest (`ResumeRunOptions.manifest`).
  - **Checkpoint contract `1.1`** adds `ledger`, `fingerprints`, `boundary`,
    `workspaces`, and `inputs`. Contract `1.0` checkpoints are still read;
    earlier releases cannot read `1.1`.

  **Additions**

  - Why a run is blocked is committed to the latest checkpoint as
    `ledger.blocked` and reported in `run.suspended` details; the ledger also
    records usage, recoveries, and granted limits across attempts.
  - Step commit points: `WorkspaceStore.commit` (optional) is called when a step
    completes with the changes since the previous commit point; the token it
    returns is recorded in the checkpoint and emitted as `workspace.committed`.
    `WorkspaceStore.version` (optional) records read-only input versions.
  - Restart from a step: `RunRequest.seed` starts a new run from a
    step-completion checkpoint, with fresh usage and the checkpoint's workspace
    tokens passed to the provider as `restoreFrom`. `RunStore.listCheckpoints`
    and `loadCheckpoint` (optional) expose restart points; the memory, file,
    and SQLite stores implement them. The memory and file stores keep every
    top-level restart point and the 10 most recent inside steps
    (`maxNestedRestartPoints`); SQLite adds a column to existing databases.
    CLI: `agent-runtime restart <run-id> [--from <step>] [--list]`; `inspect`
    lists restart points.
  - `assessManifestChange(checkpoint, manifest)` reports, without running
    anything, whether resuming or restarting with an edited manifest would be
    accepted, rerun the in-progress step, or be refused, and why.
  - A prompt step writes about two checkpoints per tool call, down from five.

## 0.9.0

No changes in this release.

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

## 0.7.1

No changes in this release.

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

## 0.6.3

No changes in this release.

## 0.6.2

No changes in this release.

## 0.6.1

### Patch Changes

- 743cc1e: Allow underscore-prefixed workspace paths such as Python's `__init__.py` in staging and helper operations. Relocate paths in the host-process test provider's workspace index so code steps can use it directly. Suppress duplicate SDK stderr logging while continuing to propagate provider failures. Clarify that `maxToolCallsPerIteration` applies cumulatively to one prompt step execution, including checkpoint resumes.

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

- ec1209b: Require patched MCP SDK and Zod releases for configured MCP connections and
  manifest/configuration validation. Refresh vulnerable transitive dependencies
  without changing runtime APIs, manifest formats, or checkpoint contracts.

## 0.5.0

No changes in this release.
