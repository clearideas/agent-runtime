import type {
  AgentManifest,
  JsonObject,
  JsonValue,
  AgentConnectionBinding,
  McpExposure,
  ToolCall,
  ToolResult,
} from "@clearideas/agent-runtime-contracts";
import type {
  ConnectionCredentialProvider,
  ConnectionCredentialRequest,
  AgentTool,
  ToolAdapter,
  ToolExecutionContext,
} from "@clearideas/agent-runtime-core/ports";
import { ClientCredentialsProvider } from "@modelcontextprotocol/sdk/client/auth-extensions.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";

import type { McpConnectionDefinition, AgentRuntimeConfig } from "./config.js";
import {
  computeMcpToolDigest,
  McpToolIntegrityError,
  MCP_TOOL_SCHEMA_DIGEST_PREFIX,
  type McpToolMetadata,
} from "./mcp-integrity.js";
import {
  resolveEnvironmentReference,
  resolveHeaders,
  resolveValueSource,
  type ValueResolutionContext,
} from "./values.js";

interface McpToolDescription {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: JsonObject;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    [key: string]: unknown;
  };
}

/** A tool offered by an MCP server, with the digest the runtime verifies against. */
export interface McpDiscoveredTool extends McpToolMetadata {
  digest: string;
  /** Whether the host configuration's `tools` allowlist includes this tool. */
  allowed: boolean;
  /** Present when the connection defines `toolIntegrity`. */
  integrity?: {
    status: "verified" | "mismatch" | "unpinned";
    expectedDigest?: string;
  };
}

export interface VerifyToolMetadataInput {
  binding: AgentConnectionBinding;
  connection: McpConnectionDefinition;
  tool: McpToolMetadata;
  /** Digest computed by the runtime with `computeMcpToolDigest`. */
  digest: string;
  /** Digest pinned in `toolIntegrity.digests`, when the tool is pinned. */
  expectedDigest?: string;
}

interface ResolvedToolBinding {
  runtimeName: string;
  toolName: string;
  connectionName: string;
  connection: McpConnectionDefinition;
  binding: AgentConnectionBinding;
  readConcurrency: number;
}

export interface ConfiguredMcpToolAdapterOptions {
  credentialProvider?: ConnectionCredentialProvider;
  /** Applied to every MCP request. Defaults to fetch with redirects disabled. */
  fetch?: FetchLike;
  /** Throws to reject use of a configured connection by this agent. */
  authorizeConnection?: (input: {
    binding: AgentConnectionBinding;
    connection: McpConnectionDefinition;
  }) => void | Promise<void>;
  /**
   * Throws to reject a discovered tool definition before it is exposed to a
   * model. Runs after any `toolIntegrity` digest check. A rejection fails
   * discovery even for optional connections.
   */
  verifyToolMetadata?: (input: VerifyToolMetadataInput) => void | Promise<void>;
  /** Throws to reject an individual tool call from either exposure. */
  authorizeTool?: (
    input: {
      binding: AgentConnectionBinding;
      connection: McpConnectionDefinition;
      toolName: string;
      call: ToolCall;
    },
    context: ToolExecutionContext,
  ) => void | Promise<void>;
}

export class ConnectionAuthorizationRequiredError extends Error {
  readonly connectionRef: string;
  readonly authorizationUrl: string | undefined;

  constructor(connectionRef: string, authorizationUrl?: string) {
    super(`Connection "${connectionRef}" requires authorization.`);
    this.name = "ConnectionAuthorizationRequiredError";
    this.connectionRef = connectionRef;
    this.authorizationUrl = authorizationUrl;
  }
}

const withTimeout = async <T>(
  operation: Promise<T>,
  milliseconds: number,
  label: string,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(new Error(`${label} timed out after ${milliseconds}ms.`)),
          milliseconds,
        );
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const jsonValue = (value: unknown): JsonValue => {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value)) as JsonValue;
};

const toolMetadata = (
  tool: McpToolDescription,
  includeOutputSchema = false,
): McpToolMetadata => ({
  name: tool.name,
  ...(tool.title !== undefined ? { title: tool.title } : {}),
  ...(tool.description !== undefined ? { description: tool.description } : {}),
  ...(tool.inputSchema !== undefined
    ? { inputSchema: jsonValue(tool.inputSchema) }
    : {}),
  ...(includeOutputSchema && tool.outputSchema !== undefined
    ? { outputSchema: jsonValue(tool.outputSchema) }
    : {}),
  ...(tool.annotations !== undefined
    ? { annotations: jsonValue(tool.annotations) as Record<string, unknown> }
    : {}),
});

const canExposeOutputSchema = (pin: string | undefined): boolean =>
  pin === undefined || pin.startsWith(MCP_TOOL_SCHEMA_DIGEST_PREFIX);

const MAXIMUM_TOOL_LIST_PAGES = 100;

/** Follows `nextCursor` so paginated servers expose their complete tool list. */
const listAllTools = async (
  client: Client,
  connection: McpConnectionDefinition,
  label: string,
): Promise<McpToolDescription[]> => {
  const tools: McpToolDescription[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAXIMUM_TOOL_LIST_PAGES; page += 1) {
    const result = (await withTimeout(
      client.listTools(cursor ? { cursor } : undefined),
      connection.connectTimeoutMs,
      label,
    )) as { tools?: McpToolDescription[]; nextCursor?: string };
    tools.push(...(result.tools ?? []));
    if (!result.nextCursor) return tools;
    cursor = result.nextCursor;
  }
  throw new Error(`${label} exceeded ${MAXIMUM_TOOL_LIST_PAGES} pages.`);
};

const inputSchema = (value: unknown): JsonObject => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return jsonValue(value) as JsonObject;
  }
  return { type: "object", properties: {}, additionalProperties: false };
};

const sanitizeToolPart = (value: string): string => {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
  return normalized || "tool";
};

const runtimeToolName = (alias: string, toolName: string): string =>
  `${sanitizeToolPart(alias)}__${sanitizeToolPart(toolName)}`.slice(0, 64);

const effectiveMode = (
  connection: McpConnectionDefinition,
  binding: AgentConnectionBinding,
): "read" | "read_write" => {
  if (connection.mode === "read") {
    if (binding.mode === "read_write") {
      throw new Error(
        `Connection "${binding.ref}" is read-only and cannot be elevated by an agent.`,
      );
    }
    return "read";
  }
  return binding.mode ?? connection.mode;
};

export const effectiveMcpExposure = (
  connection: McpConnectionDefinition,
  binding: AgentConnectionBinding,
): readonly McpExposure[] => {
  const allowed = connection.expose ?? ["model"];
  const requested = binding.expose ?? ["model"];
  for (const exposure of requested) {
    if (!allowed.includes(exposure)) {
      throw new Error(
        `Connection "${binding.ref}" does not allow ${exposure} exposure.`,
      );
    }
  }
  if (
    requested.includes("sandbox") &&
    effectiveMode(connection, binding) !== "read"
  ) {
    throw new Error(
      `Connection "${binding.ref}" must use read mode for sandbox exposure.`,
    );
  }
  return requested;
};

const allowedToolNames = (
  connection: McpConnectionDefinition,
  binding: AgentConnectionBinding,
  mode: "read" | "read_write",
): Set<string> | undefined => {
  const configured = new Set(connection.tools);
  const requested = binding.tools ? new Set(binding.tools) : undefined;
  const allowed = requested
    ? new Set([...requested].filter((name) => configured.has(name)))
    : configured;
  if (mode === "read") {
    const readTools = new Set(connection.readTools);
    return new Set([...allowed].filter((name) => readTools.has(name)));
  }
  return allowed;
};

const assertUrl = (value: string, connectionName: string): URL => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Connection "${connectionName}" URL is invalid.`);
  }
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username.length > 0 ||
    url.password.length > 0
  ) {
    throw new Error(
      `Connection "${connectionName}" must use HTTP or HTTPS without URL credentials.`,
    );
  }
  return url;
};

const connectionAuthType = (definition: McpConnectionDefinition): string =>
  definition.auth?.type ?? (definition.bearerToken ? "bearer" : "none");

const credentialRequest = (
  name: string,
  definition: McpConnectionDefinition,
  context: Partial<
    Pick<ToolExecutionContext, "runId" | "stepId" | "signal">
  > = {},
  forceRefresh = false,
): ConnectionCredentialRequest => ({
  connectionRef: name,
  authType: connectionAuthType(definition),
  ...(definition.auth?.type === "oauth" && definition.auth.profile
    ? { credentialProfile: definition.auth.profile }
    : {}),
  ...(context.runId ? { runId: context.runId } : {}),
  ...(context.stepId ? { stepId: context.stepId } : {}),
  ...(forceRefresh ? { forceRefresh: true } : {}),
  ...(context.signal ? { signal: context.signal } : {}),
});

const isUnauthorizedError = (error: unknown): boolean => {
  if (!error || typeof error !== "object") return false;
  const value = error as {
    name?: unknown;
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    message?: unknown;
  };
  if (
    value.name === "UnauthorizedError" ||
    value.status === 401 ||
    value.statusCode === 401 ||
    value.code === 401
  ) {
    return true;
  }
  const message =
    typeof value.message === "string" ? value.message.toLowerCase() : "";
  return (
    message.includes("unauthorized") ||
    message.includes("invalid_token") ||
    message.includes("invalid access token") ||
    message.includes("expired access token") ||
    message.includes("access token expired")
  );
};

const isUnauthorizedResult = (result: unknown): boolean => {
  if (
    !result ||
    typeof result !== "object" ||
    (result as { isError?: unknown }).isError !== true
  ) {
    return false;
  }
  const serialized = JSON.stringify(result).toLowerCase();
  return (
    serialized.includes("unauthorized") ||
    serialized.includes("invalid_token") ||
    serialized.includes("invalid access token") ||
    serialized.includes("expired access token") ||
    serialized.includes("access token expired")
  );
};

const createClient = async (
  name: string,
  definition: McpConnectionDefinition,
  context: ValueResolutionContext,
  options: {
    credentialProvider?: ConnectionCredentialProvider;
    clientCredentialsProvider?: OAuthClientProvider;
    fetch?: FetchLike;
    executionContext?: Partial<
      Pick<ToolExecutionContext, "runId" | "stepId" | "signal">
    >;
    forceRefresh?: boolean;
  } = {},
): Promise<{ client: Client; transport: StreamableHTTPClientTransport }> => {
  const url = assertUrl(
    resolveValueSource(definition.url, context, `Connection ${name} URL`),
    name,
  );
  const headers = resolveHeaders(definition.headers, context) ?? {};
  if (definition.auth?.type === "bearer") {
    headers.Authorization = `Bearer ${resolveEnvironmentReference(
      definition.auth.token,
      context,
      `Connection ${name}`,
    )}`;
  } else if (definition.bearerToken) {
    headers.Authorization = `Bearer ${resolveEnvironmentReference(
      definition.bearerToken,
      context,
      `Connection ${name}`,
    )}`;
  } else if (definition.auth?.type === "oauth") {
    if (!options.credentialProvider) {
      throw new Error(
        `Connection "${name}" requires a ConnectionCredentialProvider.`,
      );
    }
    const request = credentialRequest(
      name,
      definition,
      options.executionContext,
      options.forceRefresh,
    );
    const credential = await options.credentialProvider.getCredential(request);
    if (credential.status === "authorization_required") {
      throw new ConnectionAuthorizationRequiredError(
        name,
        credential.authorizationUrl,
      );
    }
    if (credential.status === "unavailable") {
      throw new Error(
        credential.message ||
          `Connection "${name}" credentials are unavailable.`,
      );
    }
    Object.assign(headers, credential.headers);
  }
  const client = new Client({ name: "agent-runtime", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(url, {
    ...(options.clientCredentialsProvider
      ? { authProvider: options.clientCredentialsProvider }
      : {}),
    ...(Object.keys(headers).length > 0 ? { requestInit: { headers } } : {}),
    fetch:
      options.fetch ??
      ((input, init) =>
        globalThis.fetch(input, { ...init, redirect: "error" })),
  });
  return { client, transport };
};

const closeClient = async (client: Client): Promise<void> => {
  await client.close().catch(() => undefined);
};

export class ConfiguredMcpToolAdapter implements ToolAdapter {
  readonly #config: AgentRuntimeConfig;
  readonly #bindings: AgentConnectionBinding[];
  readonly #context: ValueResolutionContext;
  readonly #options: ConfiguredMcpToolAdapterOptions;
  readonly #clientCredentialsProviders = new Map<string, OAuthClientProvider>();
  readonly #resolvedTools: Record<
    McpExposure,
    Map<string, ResolvedToolBinding>
  > = {
    model: new Map(),
    sandbox: new Map(),
  };
  readonly #excludedTools: Record<McpExposure, Set<string>> = {
    model: new Set(),
    sandbox: new Set(),
  };
  readonly #unavailableTools: Record<McpExposure, Map<string, string>> = {
    model: new Map(),
    sandbox: new Map(),
  };

  constructor(
    config: AgentRuntimeConfig,
    bindings: AgentConnectionBinding[],
    context: ValueResolutionContext = {},
    options: ConfiguredMcpToolAdapterOptions = {},
  ) {
    this.#config = config;
    this.#bindings = bindings;
    this.#context = context;
    this.#options = options;
  }

  listTools(): Promise<AgentTool[]> {
    return this.#listTools("model");
  }

  listSandboxTools(): Promise<AgentTool[]> {
    return this.#listTools("sandbox");
  }

  async #listTools(exposure: McpExposure): Promise<AgentTool[]> {
    const tools: AgentTool[] = [];
    const resolved = new Map<string, ResolvedToolBinding>();
    const excluded = new Set<string>();
    const unavailable = new Map<string, string>();

    for (const binding of this.#bindings) {
      const connection = this.#config.connections[binding.ref];
      if (!(binding.expose ?? ["model"]).includes(exposure)) continue;
      if (!connection) {
        if (binding.required !== false)
          throw new Error(`Unknown connection "${binding.ref}".`);
        continue;
      }
      effectiveMcpExposure(connection, binding);
      try {
        await this.#options.authorizeConnection?.({ binding, connection });
        const discovered = await this.#withClient(
          binding.ref,
          connection,
          {},
          false,
          async (client) =>
            await listAllTools(
              client,
              connection,
              `Connection ${binding.ref} tool discovery`,
            ),
        );
        const mode = effectiveMode(connection, binding);
        const allowlist = allowedToolNames(connection, binding, mode);
        for (const tool of discovered) {
          if (!tool.name || (allowlist && !allowlist.has(tool.name))) continue;
          const name = runtimeToolName(binding.alias ?? binding.ref, tool.name);
          if (!(await this.#verifyTool(binding, connection, tool))) {
            excluded.add(name);
            continue;
          }
          if (resolved.has(name)) {
            throw new Error(
              `Connection tool name collision: ${name}. Use a distinct connection alias.`,
            );
          }
          resolved.set(name, {
            runtimeName: name,
            toolName: tool.name,
            connectionName: binding.ref,
            connection,
            binding,
            readConcurrency:
              connection.readTools.includes(tool.name) &&
              tool.annotations?.readOnlyHint !== false &&
              tool.annotations?.destructiveHint !== true
                ? (connection.maxConcurrentReads ?? 1)
                : 1,
          });
          tools.push({
            name,
            ...(tool.description || tool.title
              ? { description: tool.description ?? tool.title }
              : {}),
            inputSchema: inputSchema(tool.inputSchema),
            ...(exposure === "sandbox" &&
            tool.outputSchema !== undefined &&
            canExposeOutputSchema(connection.toolIntegrity?.digests[tool.name])
              ? { outputSchema: tool.outputSchema }
              : {}),
            metadata: {
              connection: binding.ref,
              connectionAlias: binding.alias ?? binding.ref,
              sourceTool: tool.name,
              readOnly: tool.annotations?.readOnlyHint === true,
              destructive: tool.annotations?.destructiveHint === true,
            },
          });
        }
      } catch (error) {
        if (
          error instanceof McpToolIntegrityError ||
          binding.required === true ||
          connection.required === true
        )
          throw error;
        // An optional connection is down. Its tools are reported as
        // unavailable so prompt steps run without them and tell the model.
        const reason = `Connection "${binding.alias ?? binding.ref}" is unavailable: ${
          error instanceof Error ? error.message : String(error)
        }`;
        let names: Iterable<string> = connection.tools;
        try {
          names =
            allowedToolNames(
              connection,
              binding,
              effectiveMode(connection, binding),
            ) ?? connection.tools;
        } catch {
          // Keep the configured list when the binding itself is invalid.
        }
        for (const tool of names) {
          unavailable.set(
            runtimeToolName(binding.alias ?? binding.ref, tool),
            reason,
          );
        }
      }
    }

    this.#resolvedTools[exposure] = resolved;
    this.#excludedTools[exposure] = excluded;
    this.#unavailableTools[exposure] = unavailable;
    return tools;
  }

  isToolExcluded(name: string): boolean {
    return (
      !this.#resolvedTools.model.has(name) &&
      !this.#resolvedTools.sandbox.has(name) &&
      (this.#excludedTools.model.has(name) ||
        this.#excludedTools.sandbox.has(name))
    );
  }

  unavailableToolReason(name: string): string | undefined {
    return this.#resolvedTools.model.has(name)
      ? undefined
      : (this.#unavailableTools.model.get(name) ??
          this.#unavailableTools.sandbox.get(name));
  }

  /**
   * Lists every tool a configured connection offers, with digests and
   * allowlist/integrity status. Agent bindings, `authorizeConnection`, and
   * `verifyToolMetadata` are not applied because the host is the caller.
   * Hosts use this when a connection is created or reviewed; the CLI exposes
   * it as `connections inspect`.
   */
  async discoverTools(connectionRef: string): Promise<McpDiscoveredTool[]> {
    const connection = this.#config.connections[connectionRef];
    if (!connection) throw new Error(`Unknown connection "${connectionRef}".`);
    const discovered = await this.#withClient(
      connectionRef,
      connection,
      {},
      false,
      async (client) =>
        await listAllTools(
          client,
          connection,
          `Connection ${connectionRef} tool discovery`,
        ),
    );
    const allowed = new Set(connection.tools);
    return discovered
      .filter((tool) => Boolean(tool.name))
      .map((tool) => {
        const integrity = connection.toolIntegrity;
        const expectedDigest = integrity?.digests[tool.name];
        const metadata = toolMetadata(tool, true);
        const digest = computeMcpToolDigest(
          metadata,
          tool.outputSchema !== undefined,
        );
        const verificationDigest = expectedDigest
          ? computeMcpToolDigest(
              metadata,
              canExposeOutputSchema(expectedDigest),
            )
          : digest;
        return {
          ...metadata,
          digest,
          allowed: allowed.has(tool.name),
          ...(integrity
            ? {
                integrity: {
                  status:
                    expectedDigest === undefined
                      ? ("unpinned" as const)
                      : expectedDigest === verificationDigest
                        ? ("verified" as const)
                        : ("mismatch" as const),
                  ...(expectedDigest !== undefined ? { expectedDigest } : {}),
                },
              }
            : {}),
        };
      });
  }

  /**
   * Applies the connection's `toolIntegrity` policy and the host's
   * `verifyToolMetadata` callback. Returns false when the tool must be
   * excluded; throws `McpToolIntegrityError` when discovery must fail.
   */
  async #verifyTool(
    binding: AgentConnectionBinding,
    connection: McpConnectionDefinition,
    tool: McpToolDescription,
  ): Promise<boolean> {
    const integrity = connection.toolIntegrity;
    const verify = this.#options.verifyToolMetadata;
    if (!integrity && !verify) return true;
    const expectedDigest = integrity?.digests[tool.name];
    const includeOutputSchema =
      expectedDigest === undefined
        ? tool.outputSchema !== undefined
        : canExposeOutputSchema(expectedDigest);
    const metadata = toolMetadata(tool, includeOutputSchema);
    const digest = computeMcpToolDigest(metadata, includeOutputSchema);
    if (integrity) {
      const reason =
        expectedDigest === undefined
          ? "unpinned"
          : expectedDigest !== digest
            ? "mismatch"
            : undefined;
      if (reason) {
        const error = new McpToolIntegrityError({
          connectionRef: binding.ref,
          toolName: tool.name,
          reason,
          expectedDigest,
          actualDigest: digest,
          tool: metadata,
        });
        if (integrity.onFailure === "fail") throw error;
        return false;
      }
    }
    if (verify) {
      try {
        await verify({
          binding,
          connection,
          tool: metadata,
          digest,
          ...(expectedDigest !== undefined ? { expectedDigest } : {}),
        });
      } catch (cause) {
        throw new McpToolIntegrityError({
          connectionRef: binding.ref,
          toolName: tool.name,
          reason: "rejected",
          expectedDigest,
          actualDigest: digest,
          tool: metadata,
          cause,
        });
      }
    }
    return true;
  }

  readConcurrency(call: ToolCall): number | undefined {
    return this.#resolvedTools.model.get(call.name)?.readConcurrency;
  }

  async executeTool(
    call: ToolCall,
    context: ToolExecutionContext,
  ): Promise<ToolResult> {
    const exposure = context.exposure ?? "model";
    if (this.#resolvedTools[exposure].size === 0)
      await this.#listTools(exposure);
    const binding = this.#resolvedTools[exposure].get(call.name);
    if (!binding) {
      return {
        callId: call.id,
        name: call.name,
        error: {
          code: "tool_not_allowed",
          message: `Tool "${call.name}" is not available.`,
        },
      };
    }
    try {
      await this.#options.authorizeTool?.(
        {
          binding: binding.binding,
          connection: binding.connection,
          toolName: binding.toolName,
          call,
        },
        context,
      );
    } catch {
      return {
        callId: call.id,
        name: call.name,
        error: {
          code: "tool_not_authorized",
          message: `Tool "${call.name}" is not authorized for this run.`,
          retryable: false,
        },
      };
    }
    try {
      context.signal?.throwIfAborted();
      const result = await this.#withClient(
        binding.connectionName,
        binding.connection,
        context,
        false,
        async (client) => {
          context.signal?.throwIfAborted();
          const parameters = {
            name: binding.toolName,
            arguments: call.input,
            ...(context.idempotencyKey
              ? {
                  _meta: {
                    "agent-runtime/idempotency-key": context.idempotencyKey,
                  },
                }
              : {}),
          };
          const toolResult = await withTimeout(
            context.signal
              ? client.callTool(parameters, undefined, {
                  signal: context.signal,
                })
              : client.callTool(parameters),
            binding.connection.toolTimeoutMs,
            `Tool ${call.name}`,
          );
          if (isUnauthorizedResult(toolResult)) {
            const error = new Error(
              `Connection "${binding.connectionName}" is unauthorized.`,
            );
            error.name = "UnauthorizedError";
            throw error;
          }
          return toolResult;
        },
      );
      if (result.isError) {
        return {
          callId: call.id,
          name: call.name,
          error: {
            code: "mcp_tool_error",
            message: `MCP tool "${call.name}" returned an error.`,
            details: { result: jsonValue(result) },
          },
        };
      }
      return {
        callId: call.id,
        name: call.name,
        output: jsonValue(result),
        metadata: {
          connection: binding.connectionName,
          sourceTool: binding.toolName,
        },
      };
    } catch (error) {
      if (error instanceof ConnectionAuthorizationRequiredError) {
        return {
          callId: call.id,
          name: call.name,
          error: {
            code: "connection_authorization_required",
            message: error.message,
            retryable: false,
          },
        };
      }
      return {
        callId: call.id,
        name: call.name,
        error: {
          code: "mcp_tool_failed",
          message: error instanceof Error ? error.message : String(error),
          retryable: true,
        },
      };
    }
  }

  #clientCredentialsProvider(
    name: string,
    connection: McpConnectionDefinition,
  ): OAuthClientProvider | undefined {
    if (connection.auth?.type !== "client_credentials") return undefined;
    const existing = this.#clientCredentialsProviders.get(name);
    if (existing) return existing;
    const provider = new ClientCredentialsProvider({
      clientId: resolveEnvironmentReference(
        connection.auth.clientId,
        this.#context,
        `Connection ${name} client id`,
      ),
      clientSecret: resolveEnvironmentReference(
        connection.auth.clientSecret,
        this.#context,
        `Connection ${name} client secret`,
      ),
      ...(connection.auth.scopes?.length
        ? { scope: connection.auth.scopes.join(" ") }
        : {}),
    });
    this.#clientCredentialsProviders.set(name, provider);
    return provider;
  }

  async #withClient<T>(
    name: string,
    connection: McpConnectionDefinition,
    executionContext: Partial<
      Pick<ToolExecutionContext, "runId" | "stepId" | "signal">
    >,
    forceRefresh: boolean,
    operation: (client: Client) => Promise<T>,
  ): Promise<T> {
    let client: Client | undefined;
    try {
      const clientCredentialsProvider = this.#clientCredentialsProvider(
        name,
        connection,
      );
      const resources = await createClient(name, connection, this.#context, {
        ...this.#options,
        ...(clientCredentialsProvider ? { clientCredentialsProvider } : {}),
        executionContext,
        forceRefresh,
      });
      client = resources.client;
      await withTimeout(
        client.connect(resources.transport as never),
        connection.connectTimeoutMs,
        `Connection ${name}`,
      );
      return await operation(client);
    } catch (error) {
      if (
        !forceRefresh &&
        connection.auth?.type === "oauth" &&
        isUnauthorizedError(error) &&
        this.#options.credentialProvider
      ) {
        const request = credentialRequest(
          name,
          connection,
          executionContext,
          true,
        );
        await this.#options.credentialProvider.invalidateCredential?.({
          ...request,
          reason: "unauthorized",
        });
        return await this.#withClient(
          name,
          connection,
          executionContext,
          true,
          operation,
        );
      }
      throw error;
    } finally {
      if (client) await closeClient(client);
    }
  }
}

/**
 * Discovers every tool a configured connection offers, with the digest Agent
 * Runtime verifies at run time. Use this when a connection is created or
 * reviewed so the approved digests can be recorded in `toolIntegrity`.
 */
export const discoverMcpConnectionTools = (
  config: AgentRuntimeConfig,
  connectionRef: string,
  context: ValueResolutionContext = {},
  options: Pick<
    ConfiguredMcpToolAdapterOptions,
    "credentialProvider" | "fetch"
  > = {},
): Promise<McpDiscoveredTool[]> =>
  new ConfiguredMcpToolAdapter(config, [], context, options).discoverTools(
    connectionRef,
  );

export const createConfiguredToolAdapter = (
  manifest: AgentManifest,
  config: AgentRuntimeConfig,
  context: ValueResolutionContext = {},
  options: ConfiguredMcpToolAdapterOptions = {},
): ConfiguredMcpToolAdapter | undefined => {
  if (!manifest.connections?.length) return undefined;
  return new ConfiguredMcpToolAdapter(
    config,
    manifest.connections,
    context,
    options,
  );
};
