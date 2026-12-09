import { randomUUID } from "node:crypto";

import type { SandboxMcpRelay, SandboxProvider } from "./contracts.js";
import { projectMcpTools } from "./mcp-catalog.js";
import type { McpTransport } from "./mcp-relay.js";

type OpenRelay = NonNullable<SandboxProvider["openMcpRelay"]>;
type Dispatch = Parameters<OpenRelay>[1];

export class McpCommandScope {
  readonly #lifetime = new AbortController();
  #active = false;
  #dispatch: Dispatch | undefined;
  #transport: McpTransport | undefined;
  #maxConcurrentCalls?: number;

  constructor(
    readonly directory: string,
    private readonly launch: (
      dispatch: Dispatch,
      signal: AbortSignal,
      maxConcurrentCalls: number,
    ) => Promise<McpTransport>,
    private readonly guestSocket?: string,
  ) {}

  async open(
    request: Dispatch,
    options: Parameters<OpenRelay>[2],
  ): Promise<SandboxMcpRelay> {
    const commandSignal = AbortSignal.any([
      options.signal,
      this.#lifetime.signal,
    ]);
    commandSignal.throwIfAborted();
    if (this.#active)
      throw new Error("This sandbox already has an active MCP relay.");
    this.#active = true;
    let clear: (() => Promise<void>) | undefined;
    const scope = new AbortController();
    try {
      clear = await projectMcpTools(
        this.directory,
        options.tools,
        commandSignal,
      );
      const maxConcurrentCalls = options.maxConcurrentCalls ?? 1;
      if (
        !this.#transport ||
        this.#transport.signal.aborted ||
        this.#maxConcurrentCalls !== maxConcurrentCalls
      ) {
        await this.#transport?.close();
        this.#transport = undefined;
        const startup = new AbortController();
        const abortStartup = () => startup.abort(options.signal.reason);
        commandSignal.throwIfAborted();
        options.signal.addEventListener("abort", abortStartup, { once: true });
        try {
          this.#transport = await this.launch(
            async (input, signal) =>
              this.#dispatch?.(input, signal) ?? {
                error: {
                  code: "mcp_scope_closed",
                  message: "There is no active sandbox MCP command.",
                },
              },
            AbortSignal.any([startup.signal, this.#lifetime.signal]),
            maxConcurrentCalls,
          );
        } finally {
          options.signal.removeEventListener("abort", abortStartup);
        }
        this.#maxConcurrentCalls = maxConcurrentCalls;
      }
      commandSignal.throwIfAborted();
      const token = randomUUID();
      this.#dispatch = async ({ scopeToken, ...input }, signal) => {
        if (
          scopeToken !== token ||
          scope.signal.aborted ||
          commandSignal.aborted
        ) {
          return {
            error: {
              code: "mcp_scope_closed",
              message: "This command's MCP scope is unavailable.",
            },
          };
        }
        return request(
          input,
          AbortSignal.any([scope.signal, commandSignal, signal]),
        );
      };
      const clearCatalog = clear;
      let closing: Promise<void> | undefined;
      const close = async () => {
        this.#dispatch = undefined;
        scope.abort();
        try {
          await clearCatalog();
        } finally {
          this.#active = false;
        }
      };
      return {
        socket: this.guestSocket ?? this.#transport.socket,
        token,
        close: () => (closing ??= close()),
      };
    } catch (error) {
      try {
        await clear?.();
      } finally {
        this.#active = false;
      }
      throw error;
    }
  }

  async close(): Promise<void> {
    this.#dispatch = undefined;
    this.#lifetime.abort();
    await this.#transport?.close();
  }
}
