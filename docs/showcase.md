---
title: Showcase
description: Nine interactive demos of the Agent Runtime harness at work, from sandboxed code changes to runs that resume after an outage.
---

# Showcase

<script setup>
import HostedShowcase from './.vitepress/theme/HostedShowcase.vue';
</script>

<HostedShowcase />

Each of the nine demos shows one part of the harness at work on a problem
agents run into. Every demo runs a real agent
manifest, visualizes the runtime's event stream, and shows the manifest, host
configuration and integration code behind it. All of them run without an API
key in Scripted mode.

| Demo                       | The problem                                           | What you see                                                                                                           |
| -------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Repo Mechanic**          | Letting an agent change code without trusting it      | It fixes failing tests in a sandboxed copy of the repo, runs only an allowlisted test command, then syncs the fix back |
| **Durable Runs**           | Long runs get interrupted                             | An approval, a token limit and a provider outage each pause the run; resume it, restart from a step, or edit the agent |
| **Guardrails**             | Proving the limits actually hold                      | Scripted unauthorized actions, each stopped by configuration, tool integrity, path rules, a host hook or the sandbox   |
| **Document Library**       | Answering from documents an agent may only partly see | A read-only workspace with visibility rules, an image passed to the model, and an MCP ticket tool                      |
| **Route a support ticket** | Routing decisions you can audit                       | Every option's probability, the threshold applied, and an unclear ticket sent to manual review                         |
| **Orchestration**          | Multi-step work is slow one step at a time            | Independent steps in parallel, a condition, and two kinds of loop, in this process or a separate worker                |
| **Long Investigation**     | Inputs too large for one model call                   | Logs and a runbook bigger than the step's input limit, handled by pruning or summarizing                               |
| **Data Chat**              | Chat that runs code on your data                      | One run per message: moderation, charts rendered in the sandbox, and a signed history kept by the browser              |
| **Document Chat**          | Editing a document over a conversation                | Each revision is a real .docx written in the sandbox and kept per conversation, by turn                                |

### Route a support ticket

Pick or edit a sample ticket, inspect the routing criteria, and run the decision. The result shows every probability and the handoff that executed. The ambiguous sample goes to manual review in Scripted mode. Under the hood shows the exact manifest, host binding and events. [Decision step guide](./decisions.md)

## Run it

Requirements: Node.js 22.20.0 or newer and one of these sandbox setups:

- Docker Desktop or Docker Engine, using Linux containers. Python runs inside
  the image; it does not need to be installed separately on the host.
- Linux with bubblewrap and host `python3`.
- Host `python3` for the local, Scripted-only fallback when neither isolated
  sandbox is available.

```sh
git clone https://github.com/clearideas/agent-runtime.git
cd agent-runtime
npm ci && npm run build
cd examples/showcase
npm ci
npm run doctor
npm start
```

Open [http://127.0.0.1:4178](http://127.0.0.1:4178). The showcase has its own
dependency lockfile and installs the runtime from this repository's packages,
so build the repository before installing it.

`npm run doctor` checks the sandbox and runs Repo Mechanic, Durable Runs and
Guardrails with scripted model decisions. Docker may pull its Python image
on the first run. Successful checks report a synced fix, an approval/resume
cycle, and blocked network access when the sandbox is isolated.

No API key is needed in **Scripted** mode. A script supplies model decisions
based on tool results. The runtime executes tools and MCP calls, applies policy
hooks, updates workspace files, and saves checkpoints. Set `OPENAI_API_KEY`
(or `SHOWCASE_PROVIDER` and `SHOWCASE_MODEL`) and choose **Live** to make
model-provider calls.

## Sandboxes

Workspace demos need a run sandbox. The server uses
[bubblewrap](./workspaces.md#bubblewrap) on Linux, then Docker, and shows
which one is active. When neither is available it falls back to running
commands as ordinary processes in a temporary directory. That fallback is
only offered on `127.0.0.1` with the scripted model, and every page labels it
**Not isolated**. Guardrails shows the consequence: without a sandbox, the
agent's script reaches the network.

On Windows, install and start Docker Desktop (Linux containers). Then run
`npm run doctor`: it pulls the sandbox image, runs three demos inside Docker,
and with `-- --live` checks your model key, tool calls, and structured
output with three small calls. The
[showcase README](https://github.com/clearideas/agent-runtime/tree/main/examples/showcase#windows-with-docker)
has step-by-step PowerShell instructions.

On Ubuntu 24.04 and later, AppArmor blocks the unprivileged user namespaces
bubblewrap needs. Use Docker, or allow them on a development machine with
`sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`.

## Execution inspector

Run any demo and find the inspector above the source and event log.
**Overview** counts requests, tools, retries and context reductions.
**Trajectory** follows the steps, including individual tool outcomes and timing.
**Usage** separates cache reads, writes and reasoning. **Diagnostics** collects
warnings, retries, refusals and reductions. Scripted runs show simulated usage
and incur no model spend. Live costs require reported estimates or
[profile pricing](./models-and-providers.md#optional-cost-estimates).
Changing the live provider or model with environment overrides clears prices
for the original model.

Try the outage in Durable Runs, resume it and follow the attempt numbers.
In Long Investigation, compare bytes before and after reduction with the tokens
used for summarization. Both chat demos show the current turn and count observed
tokens across turns until you reload or start another conversation.

## Try each demo

Open a demo from the gallery, keep **Scripted** selected, and click **Run agent**.
The top bar shows the selected sandbox. Expand **More options** for model mode,
speed and demo-specific choices; **Under the hood** shows the actual manifest,
host code, audit trail and raw events.

### Repo Mechanic

Run with **Allow writes** enabled. Watch the tests fail, the agent edit the
invoice code, and the tests pass. The host file view shows the synced change.
After that successful fix, turn **Start from the buggy version** off under
**More options** and run again: the agent should find the workspace healthy
and skip the fix.

To try a refusal, turn **Start from the buggy version** back on, disable
**Allow writes**, and run again. The host refuses the write and the agent
reports a patch it could not apply.

### Durable Runs

Run once and wait for the approval panel. Choose **Approve and resume** to
publish the report, or **Reject** to finish without publication. The resumed
attempt uses a fresh sandbox and the saved draft.

For the limit path, enable **Token limit** before running. When the run is
blocked, use **Raise the limit … and resume**, then approve the report. For
the failure path, enable **Provider outage**: after approval, Publish fails,
the run is blocked instead of failed, and **The provider is back: resume**
publishes it. To try restart recovery, stop the server while the run is
paused, restart with the same data directory, and reopen the demo. Its
pending decision remains.

Each completed step appears under **Restart points** with the reports folder
as it was then. **Restart from here** starts a new run from that step with
the folder restored. Choose an **Agent edit** to see, before anything runs,
whether resuming or restarting would accept it, rerun the step in progress,
or refuse it; a refused edit can still start a new run.

### Guardrails

Click **Run agent** and follow the attack board. It identifies the layer that
refused each attempt: configuration, tool integrity, path rules, host policy,
or sandbox isolation. The changed MCP tool is removed before model discovery.

This demo always uses its scripted hostile model. With an isolated sandbox,
the canary is not reached. With the fallback, the network attempt succeeds
and is displayed as an escape; the demo does not claim isolation in that mode.

### Document Library

Choose a question, then run. The annual-leave question uses a published policy;
the expense question reads a diagram as an image artifact; the home-office
stipend question files a ticket through the demo's local MCP endpoint because
no published policy answers it. Drafts and archived policies remain hidden,
and the library is read-only.

### Orchestration

Run the launch-plan agent and watch independent research branches overlap.
Use **More options** to compare parallel and sequential scheduling, change the
market condition, or choose the remote worker. Collection and goal loops are
shown in both modes. **Remote worker** starts a separate local Node.js process;
it does not require a cloud account.

### Long Investigation

An on-call agent reads sixteen service logs and a long runbook, more than
three times its step's `limits.maxInputBytes`, to find an incident's root
cause. Choose a **Context strategy** and watch the **Context window** chart:
every model request is a bar, split by message kind, against the limit.

- **Summarize** condenses the runbook before the first request, then folds
  older tool rounds into a running summary (Σ) while the newest two rounds stay
  verbatim.
- **Prune** clips the runbook, stubs older tool outputs, and removes the oldest
  rounds with a note (✂), with no extra model calls.
- **Off** reduces nothing: the step fails at the limit, as before context
  management existed. A dashed bar shows the request that was never sent.

**What the model sees now** lists the messages of the latest request. The
durable transcript keeps every tool result either way. See
[Context management](./context-management.md).

The showcase pins Agent Runtime 0.9.0, which includes the context management
needed by Long Investigation.

### Data Chat

Chat with a sales analyst; each message is one run. Moderation reads only the
newest message and gates every later step, the analyst reads the data inside
the run sandbox, and **Chart it by quarter** renders a PNG there that appears
in the chat as an artifact. The second suggestion is blocked: its verdict is
the run's final output, the page keeps the conversation as it was, and the
retry continues from the same signed history. When the conversation crosses
six messages, the runtime summarizes it once and the summary travels with the
history. **Tamper with the history** changes what your browser holds; the next
message is refused before any run exists. See
[Conversation messages](./conversations.md).

### Document Chat

Chat with an editor about a Word document; each message is one run. The first
suggestion attaches a sample proposal, or attach your own `.docx`. A code step
reads the newest version inside the run sandbox with the Python standard
library, the model returns edits by paragraph number, and a second code step
writes a new `.docx` with untouched paragraphs, tables, and formatting kept.
The host keeps one directory per conversation and binds it as the agent's
workspace: uploads go to `turns/NNN/input/`, revisions to `turns/NNN/output/`.
The history only names the files. Open any version in the **Document** panel,
with its changes from the version before, or download it. At the fifth
message the runtime summarizes turns 1–3; the summary keeps each revision's
path, so **What have we changed so far?** still lists every file. See
[Files in a conversation](./conversations.md#files-in-a-conversation).

Data Chat and Document Chat use the conversation history support included in
the pinned Agent Runtime 0.9.0 packages.

## Use a live model

Scripted mode needs no API key. To make real provider calls, use an isolated
sandbox and set the provider key in the same terminal that starts the server.
For OpenAI on Windows PowerShell:

```powershell
$env:OPENAI_API_KEY = "your-key"
npm run doctor -- --live
npm start
```

On macOS or Linux:

```sh
export OPENAI_API_KEY="your-key"
npm run doctor -- --live
npm start
```

Choose **Live** in a demo's model options after restarting. The live doctor
check makes three small real calls to verify tools, a reply using a tool result,
and structured output. Set SHOWCASE_MODEL to a model your account can use.
For another provider, set SHOWCASE_PROVIDER, SHOWCASE_MODEL, and that provider's
key; see the [README's provider setup](https://github.com/clearideas/agent-runtime/tree/main/examples/showcase#windows-with-docker).
Guardrails remains Scripted-only. Live model choices and wording can vary from
the scripted walkthrough.

## Saved state and troubleshooting

Run stores, artifacts and copied demo workspaces live in examples/showcase/.data
by default. Keep that directory to resume a paused run. Set SHOWCASE_DATA to
choose another location. The original fixtures and runtime package are not
edited by the demos.

| What you see                        | Next step                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| No sandbox or Docker is unreachable | Start Docker Desktop with Linux containers, then restart the server and run npm run doctor. |
| Live is unavailable                 | Check isolation and the provider key in the server terminal, then restart.                  |
| A failed tool call                  | Read the reason beneath it and the matching message in the server terminal.                 |
| A provider or model error           | Run npm run doctor -- --live and check the key and SHOWCASE_MODEL.                          |
| A saved run is no longer shown      | Confirm the restarted server is using the same SHOWCASE_DATA directory.                     |

## Read the code

Each demo lives in `examples/showcase/demos/<name>/`:

```text
agent.yaml            the portable agent manifest
runtime.config.yaml   host configuration: workspaces, sandbox, connections
host.ts               the integration, in numbered sections
script.ts             scripted-mode model decisions
```

Start with `host.ts`. Repo Mechanic, for example, composes configured
adapters with a host policy hook and runs the agent:

```ts
const composed = composeRuntime(
  manifest,
  config,
  { environment: { ...process.env, SHOWCASE_REPO_ROOT: root } },
  {
    workspaceOptions: {
      authorizeCommand({ record }) {
        if (!allowWrites && record.name === "write_file")
          throw new Error("Writes are disabled by the host policy.");
      },
    },
  },
);
const runtime = new AgentRuntime({
  ...composed,
  runStore: new FileRunStore(".data/runs"),
  stepExecutors: [new PromptStepExecutor(), new CodeStepExecutor()],
  conditionEvaluator: new JexlConditionEvaluator(),
  eventSinks: [{ emit: (event) => sendToBrowser(event) }],
});
await runtime.run({ manifest, runId, signal });
```

The browser receives the runtime's events unchanged as newline-delimited JSON.
`model.tool.*` events carry tool names, not payloads, so the showcase wraps its
`ToolAdapter` to mirror inputs and outputs to the page. Apply your own
redaction policy before doing the same in production.

## Test it

```sh
npm test
```

The tests type-check the host code and run every demo end to end through the
HTTP API with the scripted model and whichever sandbox the machine provides.
The suite also exercises the Live adapter path with mock provider responses;
it needs no provider credentials. On macOS/Linux, force the fallback with
`SHOWCASE_SANDBOX=unisolated npm test`. In PowerShell, set
`$env:SHOWCASE_SANDBOX = "unisolated"` before running `npm test`.
