# Decisions

Use a decision step when the agent has a finite set of choices, a yes/no question, or an ordered rubric. The host binds a name such as `triage` to a provider. Each step evaluates one question against its explicit input. A later step can use the result in a `when` expression.

## Run a decision

<<< ../examples/manifests/decision.agent.yaml

From the repository root, set the credential for the binding you want to use and run one of the following. Each command makes one live decision call. A decision-only agent runs without a chat model.

### OpenAI Luna

<<< ../examples/showcase/demos/decisions/runtime.config.yaml

```sh
# Set OPENAI_API_KEY in your environment.
npx agent-runtime run examples/manifests/decision.agent.yaml --config examples/showcase/demos/decisions/runtime.config.yaml --format pretty
```

### TypeSafe Jev

<<< ../examples/showcase/demos/decisions/jev.config.yaml

```sh
# Set TYPESAFE_AI_API_KEY in your environment.
npx agent-runtime run examples/manifests/decision.agent.yaml --config examples/showcase/demos/decisions/jev.config.yaml --format pretty
```

TypeScript calls the native provider through AI SDK. Install optional dependencies to use Jev. Python calls the same native endpoints through HTTPX. A host can expose either binding. Manifests supply a reference and cannot select a provider URL or credential.

## Write the question and read the answer

| Question type | Criteria                                                    | Output                                                                 |
| ------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| `choice`      | A map of 2–255 stable option keys to descriptions           | `choice` and a `probabilities` map keyed by option                     |
| `boolean`     | A yes/no question in `instructions`                         | `probabilityTrue`, between 0 and 1                                     |
| `score`       | An ordered list of 2–10 descriptions from lowest to highest | Fractional `score` and `probabilities` keyed by zero-based level index |

For example, `question: { type: boolean, instructions: "Is the customer explicitly requesting a refund?" }` can feed `when: refund.probabilityTrue >= 0.85`. A score rubric such as `[unusable, incomplete, ready]` ranges from 0 to 2. The score is the probability-weighted level index. Probabilities can be rounded. When a provider supplies its own confidence statistic, the step records it separately in `metadata.providerConfidence`. Use the answer probabilities for routing. Validate your workflow's thresholds against representative examples for each provider.

Use `input: { fromVariable: ticket }` for a variable or a dotted path. Use `input: { literal: ... }` for a JSON value. A missing binding fails preflight. A refusal or invalid provider answer follows the step's failure policy. Completed decisions retain their answer on resume. Each successful call records its binding, resolved model, duration and reported token usage in the run. Provider fees depend on your account.

## Follow a branch

The [ticket-routing showcase](./showcase.md#route-a-support-ticket) executes this manifest. A billing or technical probability of at least 0.80 triggers the corresponding handoff. A lower result triggers manual review, even when billing or technical wins the choice.

<<< ../examples/showcase/demos/decisions/agent.yaml
