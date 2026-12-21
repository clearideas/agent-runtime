---
title: Models and providers
description: Configure hosted providers, reusable model profiles, local models, and custom model adapters.
---

# Models and providers

## Built-in providers

For decision steps, configure [decision model bindings](./decisions.md) separately. A host can bind Luna, Jev, or both.

The runtime includes AI SDK drivers for:

| Provider name        | Driver               | Default environment variable   |
| -------------------- | -------------------- | ------------------------------ |
| `openai`             | OpenAI               | `OPENAI_API_KEY`               |
| `anthropic`          | Anthropic            | `ANTHROPIC_API_KEY`            |
| `google` or `gemini` | Google Generative AI | `GOOGLE_GENERATIVE_AI_API_KEY` |
| `xai` or `grok`      | xAI                  | `XAI_API_KEY`                  |
| `groq`               | Groq                 | `GROQ_API_KEY`                 |
| `cohere`             | Cohere               | `COHERE_API_KEY`               |

An explicit model reference uses the provider's conventional environment
variable:

```yaml
model:
  provider: openai
  model: gpt-5.6
```

## Model profiles

Model profiles define reusable deployment settings:

```yaml
version: "1.0"
providers:
  primary-openai:
    driver: openai
    apiKey:
      env: TEAM_OPENAI_API_KEY
models:
  fast:
    provider: primary-openai
    model: gpt-5.4-mini
    options:
      openai:
        reasoningEffort: low
    capabilities:
      streaming: true
      tools: true
      structuredOutput: true
      reasoning: false
      maxInputTokens: 128000
      maxOutputTokens: 16384
```

The agent manifest uses:

```yaml
model:
  ref: fast
```

Profile and per-step `options` are forwarded as AI SDK `providerOptions`, so
they must use the provider-keyed shape required by that SDK. Per-step values
are merged over profile defaults. The runtime rejects tool use or structured
output when the profile disables them, and enforces the declared per-step
output-token limit. `maxInputTokens` sizes [context reduction](./context-management.md):
by default a prompt step reduces its input before it reaches 80% of the
window. Other capability fields record the selected deployment's
capabilities.

A summarizer model named in a [context policy](./context-management.md) is a
model reference like any other: host model policy applies to it, and its
provider must be configured.

## Optional cost estimates

A host can add prices to a model profile. These illustrative rates are per
million tokens. Select the profile with `model: { ref: primary }` in the manifest.

```yaml
version: "1.0"
models:
  primary:
    provider: openai
    model: gpt-5.4-mini
    pricing:
      currency: USD
      inputPerMillion: 2.50
      outputPerMillion: 10
      cachedInputPerMillion: 0.25
      cacheWritePerMillion: 3
```

Both input and output rates are required. Rates must be finite and nonnegative.
Use one three-letter uppercase currency across the configuration and keep it
consistent across resumes and custom adapters. The host maintains these rates.
Direct provider references do not inherit a profile's pricing.

Cache reads and writes replace ordinary input at their respective rates. Omit
either rate to charge ordinary input for that subset. Output already includes
reasoning. With the example rates, 1,000 input tokens including 200 cache reads
and 100 output tokens cost an estimated USD 0.00305.

The configured adapter writes `usage.estimatedCost` and `usage.metadata.currency`
when both token counts are available. An adapter's own estimate takes precedence,
including zero. Missing prices, estimated token counts and inconsistent cache
counts leave the cost unknown. [Run limits](./execution-policies.md) check
`maxEstimatedCost` against accumulated estimates at checkpoint boundaries.
A request can overshoot the limit and unpriced calls do not count toward it.
Use provider billing controls for a hard spending cap.

## Hosted authorization policy

Local quick starts may use explicit provider and model names. A service that
accepts agent manifests from users should restrict those choices with a host
policy:

```ts
const runtime = composeRuntime(
  manifest,
  config,
  {},
  {
    modelPolicy: {
      requireProfiles: true,
      allowedProviders: ["primary-openai"],
      allowedModels: ["primary-openai/gpt-5.6"],
      allowManifestOptions: false,
    },
  },
);
```

`requireProfiles` limits manifests to host-defined profiles.
`allowedProviders` and `allowedModels` constrain the resolved deployment.
`allowManifestOptions: false` prevents manifests from adding or overriding
provider options. `authorizeModel` is available for tenant- or run-specific
policy.

## OpenAI-compatible endpoints

Use `openai-compatible` for Ollama, LM Studio, vLLM, or another self-hosted or
managed compatible API:

```yaml
version: "1.0"
providers:
  local:
    driver: openai-compatible
    baseURL: http://127.0.0.1:11434/v1
    includeUsage: true
  private-vllm:
    driver: openai-compatible
    baseURL:
      env: PRIVATE_VLLM_BASE_URL
    apiKey:
      env: PRIVATE_VLLM_API_KEY
    headers:
      X-Tenant-ID:
        env: PRIVATE_VLLM_TENANT
models:
  local-gemma:
    provider: local
    model: gemma4
```

Base URLs must use HTTP or HTTPS and cannot contain embedded credentials.
For OpenAI-compatible endpoints that accept assistant reasoning history in
`reasoning`, such as Cerebras, set `reasoningHistoryField: reasoning` on the
provider. The default field is `reasoning_content`.

## Custom model adapters

Implement `ModelAdapter` when an endpoint is not compatible with a built-in
driver:

```ts
interface ModelAdapter {
  generate(request: ModelRequest): Promise<ModelResult>;
  stream?(request: ModelRequest): AsyncIterable<ModelEvent>;
  describeModel?(model: string): ModelDescription | undefined;
}
```

`describeModel` reports `maxInputTokens` and `maxOutputTokens` for a model, so
prompt steps can size context reduction and output repair. The configured
adapter derives them from model profile capabilities.

`ModelRequest.toolChoice` is `none` when a prompt step asks for a final answer
after its tool-call limit; tools stay defined so providers accept the history.
Adapters should classify provider errors where they can: an error with
`code: "MODEL_CONTEXT_OVERFLOW"` triggers context reduction, and errors marked
`retryable: true` (or with a retryable HTTP status) are retried by the
[model retry policy](./execution-policies.md#model-errors).

`ModelAdapter` receives a resolved `provider/model` or `ref/profile`
identifier and returns transcript items, tool calls, usage, and completion
metadata.

When `stream` is absent, Agent Runtime emits one completed result. Streaming
adapters emit `text-delta`, optional `reasoning-delta`, `tool-call`, and one
terminal `completed` event.

## Secret handling

- Put environment references in host configuration, not literal keys.
- Do not put secrets in manifests, variables, provider options, event payloads, or metadata.
- Treat runtime modules as trusted host code; they can read the process environment.
- Remote execution adapters must encrypt credentials in transit and define key
  management and rotation. See
  [remote execution security](./remote-execution.md#security-and-delivery).
- Do not retain provider credentials in reused compute containers after a run.
