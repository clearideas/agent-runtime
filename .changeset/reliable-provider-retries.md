---
"@clearideas/agent-runtime": patch
"@clearideas/agent-runtime-core": patch
"@clearideas/agent-runtime-step-prompt": patch
"@clearideas/agent-runtime-model-ai-sdk": patch
"@clearideas/agent-runtime-config": patch
---

Honor the configured retry budget for prompt and summary requests in TypeScript and Python. The default now allows three attempts instead of up to nine when providers keep returning transient errors. Set `modelRetry.maxAttempts` to `1` to disable these retries. Provider retry hints can extend backoff up to `maxDelayMs`. Standalone adapters keep their retry defaults.

Update AI SDK to 7.1.15 and support Pydantic AI 2.83, including its updated Cohere message mapping.
