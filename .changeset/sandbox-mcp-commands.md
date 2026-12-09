---
"@clearideas/agent-runtime-config": minor
"@clearideas/agent-runtime-contracts": minor
"@clearideas/agent-runtime-core": minor
"@clearideas/agent-runtime-sandbox": minor
"@clearideas/agent-runtime-sandbox-modal": minor
"@clearideas/agent-runtime-step-prompt": minor
"@clearideas/agent-runtime-step-standard": minor
---

Add contract-controlled model and sandbox MCP exposure in TypeScript and Python. Authorized Docker and Bubblewrap sandbox commands can discover read-only MCP tools as executable files, call them with JSON arguments, and process their results locally using the host-managed connection. Modal gateways can opt in through an optional command relay hook. Existing manifests default to model exposure.

Hosts can opt into bounded parallel reads across model-requested tools and concurrent calls through the sandbox relay.

Docker and Bubblewrap reuse one relay per run with a separate grant for each command. The bundled Python client lets scripts call the same read-only MCP tools in process. OpenAI-compatible provider profiles can select the assistant reasoning history field used by Cerebras.
