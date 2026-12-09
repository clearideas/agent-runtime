# `@clearideas/agent-runtime-sandbox-modal`

Implements `SandboxProvider` for Modal. Applications provide
`ModalSandboxGateway`, the Modal SDK integration, and credentials. The provider
supports code steps and artifact generation.

For sandbox MCP, provide the gateway's optional `openMcpRelay` hook. The host
gateway projects the approved command catalog, relays requests to the runtime
dispatcher, and revokes each command's grant when the relay scope closes.
