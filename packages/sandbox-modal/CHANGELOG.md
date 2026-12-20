# @clearideas/agent-runtime-sandbox-modal

## 1.3.0

### Patch Changes

- @clearideas/agent-runtime-sandbox@1.3.0

## 1.2.2

### Patch Changes

- @clearideas/agent-runtime-sandbox@1.2.2

## 1.2.1

### Patch Changes

- @clearideas/agent-runtime-sandbox@1.2.1

## 1.2.0

### Minor Changes

- 32bfbf7: Add contract-controlled model and sandbox MCP exposure in TypeScript and Python. Authorized Docker and Bubblewrap sandbox commands can discover read-only MCP tools as executable files, call them with JSON arguments, and process their results locally using the host-managed connection. Modal gateways can opt in through an optional command relay hook. Existing manifests default to model exposure.

  Hosts can opt into bounded parallel reads across model-requested tools and concurrent calls through the sandbox relay.

  Docker and Bubblewrap reuse one relay per run with a separate grant for each command. The bundled Python client lets scripts call the same read-only MCP tools in process. OpenAI-compatible provider profiles can select the assistant reasoning history field used by Cerebras.

### Patch Changes

- Updated dependencies [32bfbf7]
  - @clearideas/agent-runtime-sandbox@1.2.0

## 1.1.2

### Patch Changes

- @clearideas/agent-runtime-sandbox@1.1.2

## 1.1.1

### Patch Changes

- @clearideas/agent-runtime-sandbox@1.1.1

## 1.1.0

### Patch Changes

- @clearideas/agent-runtime-sandbox@1.1.0

## 1.0.2

### Patch Changes

- @clearideas/agent-runtime-sandbox@1.0.2

## 1.0.1

### Patch Changes

- @clearideas/agent-runtime-sandbox@1.0.1

## 1.0.0

### Patch Changes

- @clearideas/agent-runtime-sandbox@1.0.0

## 0.10.0

### Patch Changes

- Updated dependencies [4713bbb]
- Updated dependencies [4713bbb]
  - @clearideas/agent-runtime-sandbox@0.10.0

## 0.9.0

### Patch Changes

- @clearideas/agent-runtime-sandbox@0.9.0

## 0.8.0

### Patch Changes

- @clearideas/agent-runtime-sandbox@0.8.0

## 0.7.1

### Patch Changes

- @clearideas/agent-runtime-sandbox@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies
  - @clearideas/agent-runtime-sandbox@0.7.0

## 0.6.3

### Patch Changes

- @clearideas/agent-runtime-sandbox@0.6.3

## 0.6.2

### Patch Changes

- @clearideas/agent-runtime-sandbox@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [743cc1e]
  - @clearideas/agent-runtime-sandbox@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [7a9b18c]
  - @clearideas/agent-runtime-sandbox@0.6.0

## 0.5.0

### Patch Changes

- @clearideas/agent-runtime-sandbox@0.5.0
