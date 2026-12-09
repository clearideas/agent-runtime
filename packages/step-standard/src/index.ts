import type {
  ApprovalStep,
  CodeStep,
  JsonObject,
  JsonValue,
  AgentVariableOverride,
  SubRunStep,
  VariableState,
  WebhookStep,
} from "@clearideas/agent-runtime-contracts";
import type {
  StepExecutionContext,
  StepExecutionResult,
  StepExecutor,
  StepPreflightContext,
} from "@clearideas/agent-runtime-core";
import {
  compilePromptTemplate,
  createErrorSuspension,
  createLimitSuspension,
  RunCancelledError,
  RunSuspendedError,
  withoutMessagesView,
} from "@clearideas/agent-runtime-core";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type Sleep = (delayMs: number, signal?: AbortSignal) => Promise<void>;

export interface ApprovalStepExecutorOptions {
  /** Human approvals have no default deadline. */
  timeoutMs?: number;
}

export interface WebhookStepExecutorOptions {
  fetch?: FetchLike;
  /**
   * Authorizes the destination immediately before each request. Hosted
   * applications should enforce an allowlist or an egress policy here.
   */
  authorizeDestination?: (
    url: URL,
    context: {
      runId: string;
      stepId: string;
      method: string;
      attempt: number;
      signal?: AbortSignal;
    },
  ) => void | Promise<void>;
  /**
   * Permits webhook requests without a destination policy. Intended only for
   * trusted, local manifests.
   */
  allowUnsafeDestinations?: boolean;
  sleep?: Sleep;
  defaultTimeoutMs?: number;
  maximumTimeoutMs?: number;
  maximumRetries?: number;
  maximumRequestBytes?: number;
  maximumResponseBytes?: number;
  retryBaseDelayMs?: number;
  retryMaximumDelayMs?: number;
  retryableStatuses?: ReadonlySet<number>;
  now?: () => number;
}

export interface CodeStepExecutorOptions {
  defaultTimeoutMs?: number;
  maximumTimeoutMs?: number;
}

const getMappedVariable = (
  variables: Readonly<VariableState>,
  path: string,
): JsonValue | undefined => {
  let current: unknown = variables;
  for (const segment of path.split(".")) {
    if (
      current == null ||
      typeof current !== "object" ||
      Array.isArray(current)
    ) {
      return undefined;
    }
    const record = current as Record<string, unknown>;
    const lower = segment.toLowerCase();
    const key = Object.keys(record).find(
      (candidate) => candidate.toLowerCase() === lower,
    );
    if (!key) return undefined;
    current = record[key];
  }
  return current as JsonValue | undefined;
};

/**
 * Executes an isolated nested run. variableMappings maps child variable names
 * to parent variable paths; without mappings the parent state is cloned.
 */
export class SubRunStepExecutor implements StepExecutor<SubRunStep> {
  readonly type = "sub-run" as const;

  preflight(step: SubRunStep, context: StepPreflightContext): string[] {
    return context.subRuns
      ? []
      : [`Sub-run step ${step.id} requires a SubRunAdapter.`];
  }

  async execute(
    context: StepExecutionContext & { step: SubRunStep },
  ): Promise<StepExecutionResult> {
    if (!context.subRuns) {
      throw new Error(
        `Sub-run step ${context.step.id} requires a SubRunAdapter`,
      );
    }
    if (context.signal?.aborted) throw abortReason(context.signal);
    const variableState: VariableState = context.step.variableMappings
      ? Object.fromEntries(
          Object.entries(context.step.variableMappings).flatMap(
            ([target, source]) => {
              const value = getMappedVariable(context.variables, source);
              return value === undefined
                ? []
                : [[target, structuredClone(value)]];
            },
          ),
        )
      : withoutMessagesView(
          context.manifest,
          structuredClone(context.variables as VariableState),
        );
    const variables: AgentVariableOverride[] = Object.entries(
      variableState,
    ).map(([key, value]) => ({ key, value }));
    // Only a step that sets history forwards it, signed for the same scope.
    const forwarded = context.history?.explicit
      ? context.history.messages
      : undefined;
    const forwardedSignature = forwarded
      ? await context.history!.sign(forwarded)
      : undefined;

    await context.emit("sub-run.started", {
      hasInlineManifest: context.step.manifest != null,
      hasManifestReference: context.step.manifestRef != null,
      mappedVariableCount: variables.length,
      ...(forwarded ? { forwardedMessages: forwarded.length } : {}),
    });
    const resumeContinuation =
      context.resume?.continuation?.type === "sub-run" &&
      context.resume.continuation.stepId === context.step.id &&
      context.resume.continuation.adapter != null &&
      typeof context.resume.continuation.adapter === "object" &&
      !Array.isArray(context.resume.continuation.adapter)
        ? context.resume.continuation.adapter
        : undefined;
    await context.checkpoint?.({
      state: structuredClone(context.variables as VariableState),
      continuation: {
        type: "sub-run",
        phase: "launching",
        stepId: context.step.id,
        ...(resumeContinuation
          ? { adapter: structuredClone(resumeContinuation) }
          : {}),
      },
    });
    const result = await context.subRuns.execute(
      {
        parentRunId: context.runId,
        stepId: context.step.id,
        ...(context.step.manifest ? { manifest: context.step.manifest } : {}),
        ...(context.step.manifestRef
          ? { manifestReference: context.step.manifestRef }
          : {}),
        variables,
        ...(forwarded ? { messages: structuredClone(forwarded) } : {}),
        ...(forwardedSignature
          ? { messagesSignature: forwardedSignature }
          : {}),
        ...(forwarded && context.history?.scope != null
          ? { messagesScope: context.history.scope }
          : {}),
        ...(resumeContinuation
          ? { continuation: structuredClone(resumeContinuation) }
          : {}),
      },
      context.signal ? { signal: context.signal } : undefined,
    );
    if (result.status === "suspended") {
      if (!context.checkpoint) {
        throw new Error(
          `Sub-run step ${context.step.id} cannot suspend without checkpoint support`,
        );
      }
      const continuation = result.continuation ?? { childRunId: result.runId };
      await context.checkpoint({
        state: structuredClone(context.variables as VariableState),
        continuation: {
          type: "sub-run",
          phase: "waiting",
          stepId: context.step.id,
          childRunId: result.runId,
          adapter: structuredClone(continuation),
        },
      });
      throw new RunSuspendedError("sub-run", {
        stepId: context.step.id,
        childRunId: result.runId,
      });
    }
    await context.emit("sub-run.completed", {
      childRunId: result.runId,
      hasOutput: result.output !== undefined,
      artifactCount: result.artifacts?.length ?? 0,
    });
    const patch = statePatch(context.step.outputVariable, result.output);
    return {
      ...(result.output === undefined ? {} : { output: result.output }),
      ...(patch ? { statePatch: patch } : {}),
      ...(result.transcript ? { transcript: result.transcript } : {}),
      ...(result.artifacts ? { artifacts: result.artifacts } : {}),
      metadata: {
        childRunId: result.runId,
        hasOutput: result.output !== undefined,
        artifactCount: result.artifacts?.length ?? 0,
      },
    };
  }
}

export class ApprovalRejectedError extends Error {
  readonly action: ApprovalStep["action"];

  constructor(stepId: string, action: ApprovalStep["action"]) {
    super(`Approval was rejected for step ${stepId}`);
    this.name = "ApprovalRejectedError";
    this.action = action;
  }
}

export class ApprovalTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(`Approval did not resolve within ${timeoutMs}ms`);
    this.name = "ApprovalTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export class WebhookHttpError extends Error {
  readonly status: number;
  readonly attempts: number;

  constructor(status: number, attempts: number) {
    super(`Webhook returned HTTP ${status} after ${attempts} attempt(s)`);
    this.name = "WebhookHttpError";
    this.status = status;
    this.attempts = attempts;
  }
}

export class WebhookTimeoutError extends Error {
  readonly timeoutMs: number;
  readonly attempts: number;

  constructor(timeoutMs: number, attempts: number) {
    super(`Webhook timed out after ${timeoutMs}ms on attempt ${attempts}`);
    this.name = "WebhookTimeoutError";
    this.timeoutMs = timeoutMs;
    this.attempts = attempts;
  }
}

export class WebhookNetworkError extends Error {
  readonly attempts: number;

  constructor(attempts: number) {
    super(`Webhook request failed after ${attempts} attempt(s)`);
    this.name = "WebhookNetworkError";
    this.attempts = attempts;
  }
}

export class WebhookResponseError extends Error {
  readonly status: number;

  constructor(status: number, reason: "too-large" | "invalid-json") {
    super(
      reason === "too-large"
        ? `Webhook response exceeded the configured size limit (HTTP ${status})`
        : `Webhook returned invalid JSON (HTTP ${status})`,
    );
    this.name = "WebhookResponseError";
    this.status = status;
  }
}

export class SandboxExecutionError extends Error {
  readonly exitCode: number;

  constructor(stepId: string, exitCode: number) {
    super(
      `Sandbox execution failed for step ${stepId} with exit code ${exitCode}`,
    );
    this.name = "SandboxExecutionError";
    this.exitCode = exitCode;
  }
}

export class SandboxTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(`Sandbox execution timed out after ${timeoutMs}ms`);
    this.name = "SandboxTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

const abortReason = (signal: AbortSignal): Error =>
  signal.reason instanceof Error
    ? signal.reason
    : new Error("Operation aborted");

interface OperationSignal {
  signal: AbortSignal;
  didTimeOut(): boolean;
  dispose(): void;
}

const operationSignal = (
  parent: AbortSignal | undefined,
  timeoutMs: number | undefined,
): OperationSignal => {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onParentAbort = (): void => controller.abort(parent?.reason);

  if (parent?.aborted) controller.abort(parent.reason);
  else parent?.addEventListener("abort", onParentAbort, { once: true });

  if (timeoutMs !== undefined) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("Operation timed out"));
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    didTimeOut: () => timedOut,
    dispose: () => {
      if (timer !== undefined) clearTimeout(timer);
      parent?.removeEventListener("abort", onParentAbort);
    },
  };
};

const raceWithSignal = async <T>(
  start: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> => {
  if (signal.aborted) throw abortReason(signal);
  return new Promise<T>((resolve, reject) => {
    const cleanup = (): void => signal.removeEventListener("abort", onAbort);
    const onAbort = (): void => {
      cleanup();
      reject(abortReason(signal));
    };
    // Subscribe before invoking host code: start() may abort synchronously.
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
      return;
    }
    try {
      Promise.resolve(start()).then(
        (value) => {
          cleanup();
          resolve(value);
        },
        (error) => {
          cleanup();
          reject(error);
        },
      );
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
};

const byteLength = (value: string): number =>
  new TextEncoder().encode(value).byteLength;

const positiveInteger = (
  value: number | undefined,
  fallback: number,
  maximum: number,
  label: string,
): number => {
  const selected = value ?? fallback;
  if (!Number.isInteger(selected) || selected <= 0 || selected > maximum) {
    throw new Error(`${label} must be an integer between 1 and ${maximum}`);
  }
  return selected;
};

const nonNegativeInteger = (
  value: number,
  maximum: number,
  label: string,
): number => {
  if (!Number.isInteger(value) || value < 0 || value > maximum) {
    throw new Error(`${label} must be an integer between 0 and ${maximum}`);
  }
  return value;
};

const defaultSleep: Sleep = async (delayMs, signal) => {
  if (signal?.aborted) throw abortReason(signal);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    const onAbort = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(signal ? abortReason(signal) : new Error("Operation aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
};

const statePatch = (
  outputVariable: string | undefined,
  output: JsonValue | undefined,
): StepExecutionResult["statePatch"] =>
  outputVariable && output !== undefined
    ? { set: { [outputVariable]: output } }
    : undefined;

export class ApprovalStepExecutor implements StepExecutor<ApprovalStep> {
  readonly type = "approval" as const;
  readonly #timeoutMs: number | undefined;

  preflight(step: ApprovalStep, context: StepPreflightContext): string[] {
    return context.approvals
      ? []
      : [`Approval step ${step.id} requires an ApprovalAdapter.`];
  }

  constructor(options: ApprovalStepExecutorOptions = {}) {
    if (
      options.timeoutMs !== undefined &&
      (!Number.isInteger(options.timeoutMs) || options.timeoutMs <= 0)
    ) {
      throw new Error("Approval timeoutMs must be a positive integer");
    }
    this.#timeoutMs = options.timeoutMs;
  }

  async execute(
    context: StepExecutionContext & { step: ApprovalStep },
  ): Promise<StepExecutionResult> {
    if (!context.approvals) {
      throw new Error(
        `Approval step ${context.step.id} requires an ApprovalAdapter`,
      );
    }
    const approvals = context.approvals;
    if (context.signal?.aborted) throw abortReason(context.signal);

    await context.emit("approval.requested", {
      action: context.step.action ?? "pause",
    });
    const operation = operationSignal(context.signal, this.#timeoutMs);
    let result;
    try {
      result = await raceWithSignal(
        () =>
          approvals.requestApproval(
            {
              runId: context.runId,
              stepId: context.step.id,
              prompt: compilePromptTemplate(
                context.step.prompt,
                context.variables,
              ),
              ...(context.step.metadata
                ? { details: context.step.metadata }
                : {}),
            },
            { signal: operation.signal },
          ),
        operation.signal,
      );
    } catch (error) {
      if (operation.didTimeOut() && this.#timeoutMs !== undefined) {
        throw new ApprovalTimeoutError(this.#timeoutMs);
      }
      throw error;
    } finally {
      operation.dispose();
    }

    await context.emit("approval.resolved", {
      approved: result.approved,
      respondedAt: result.respondedAt,
      hasResponse: result.response !== undefined,
    });
    if (!result.approved) {
      const onReject = context.step.onReject ?? "fail";
      if (onReject === "cancel") {
        throw new RunCancelledError(
          `Approval was rejected for step ${context.step.id}; the run was cancelled.`,
          { stepId: context.step.id },
        );
      }
      if (onReject === "continue" || onReject === "complete") {
        const rejected: JsonObject = {
          approved: false,
          respondedAt: result.respondedAt,
          ...(result.response !== undefined
            ? { response: result.response }
            : {}),
        };
        const rejectedPatch = statePatch(context.step.outputVariable, rejected);
        return {
          output: rejected,
          ...(rejectedPatch ? { statePatch: rejectedPatch } : {}),
          ...(onReject === "complete" ? { endRun: true } : {}),
          metadata: {
            approved: false,
            hasResponse: result.response !== undefined,
            action: context.step.action ?? "pause",
            onReject,
          },
        };
      }
      throw new ApprovalRejectedError(context.step.id, context.step.action);
    }

    const output: JsonObject = {
      approved: true,
      respondedAt: result.respondedAt,
      ...(result.response !== undefined ? { response: result.response } : {}),
    };
    const patch = statePatch(context.step.outputVariable, output);
    return {
      output,
      ...(patch ? { statePatch: patch } : {}),
      metadata: {
        approved: true,
        hasResponse: result.response !== undefined,
        action: context.step.action ?? "pause",
      },
    };
  }
}

const DEFAULT_RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

const setHeader = (headers: Headers, name: string, value: string): void => {
  if (!headers.has(name)) headers.set(name, value);
};

const responseDelayMs = (
  response: Response,
  calculatedDelayMs: number,
  maximumDelayMs: number,
  now: () => number,
): number => {
  const retryAfter = response.headers.get("retry-after")?.trim();
  if (!retryAfter) return calculatedDelayMs;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1_000, maximumDelayMs);
  }
  const date = Date.parse(retryAfter);
  return Number.isNaN(date)
    ? calculatedDelayMs
    : Math.min(Math.max(0, date - now()), maximumDelayMs);
};

const readWebhookOutput = async (
  response: Response,
  maximumBytes: number,
): Promise<JsonValue | undefined> => {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new WebhookResponseError(response.status, "too-large");
  }
  let text = "";
  if (response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let receivedBytes = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        receivedBytes += chunk.value.byteLength;
        if (receivedBytes > maximumBytes) {
          await reader.cancel().catch(() => undefined);
          throw new WebhookResponseError(response.status, "too-large");
        }
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }
  if (text.length === 0) return undefined;
  if (!response.headers.get("content-type")?.toLowerCase().includes("json")) {
    return text;
  }
  try {
    return JSON.parse(text) as JsonValue;
  } catch {
    throw new WebhookResponseError(response.status, "invalid-json");
  }
};

export class WebhookStepExecutor implements StepExecutor<WebhookStep> {
  readonly type = "webhook" as const;
  readonly #fetch: FetchLike;
  readonly #authorizeDestination:
    NonNullable<WebhookStepExecutorOptions["authorizeDestination"]> | undefined;
  readonly #allowUnsafeDestinations: boolean;
  readonly #sleep: Sleep;
  readonly #defaultTimeoutMs: number;
  readonly #maximumTimeoutMs: number;
  readonly #maximumRetries: number;
  readonly #maximumRequestBytes: number;
  readonly #maximumResponseBytes: number;
  readonly #retryBaseDelayMs: number;
  readonly #retryMaximumDelayMs: number;
  readonly #retryableStatuses: ReadonlySet<number>;
  readonly #now: () => number;

  constructor(options: WebhookStepExecutorOptions = {}) {
    const availableFetch = options.fetch ?? globalThis.fetch;
    if (!availableFetch) throw new Error("WebhookStepExecutor requires fetch");
    if (
      !options.authorizeDestination &&
      options.allowUnsafeDestinations !== true
    ) {
      throw new Error(
        "WebhookStepExecutor requires authorizeDestination. " +
          "Use allowUnsafeDestinations only for trusted local manifests.",
      );
    }
    this.#fetch = availableFetch.bind(globalThis);
    this.#authorizeDestination = options.authorizeDestination;
    this.#allowUnsafeDestinations = options.allowUnsafeDestinations === true;
    this.#sleep = options.sleep ?? defaultSleep;
    this.#defaultTimeoutMs = options.defaultTimeoutMs ?? 30_000;
    this.#maximumTimeoutMs = options.maximumTimeoutMs ?? 300_000;
    this.#maximumRetries = options.maximumRetries ?? 10;
    this.#maximumRequestBytes = options.maximumRequestBytes ?? 1_048_576;
    this.#maximumResponseBytes = options.maximumResponseBytes ?? 1_048_576;
    this.#retryBaseDelayMs = options.retryBaseDelayMs ?? 250;
    this.#retryMaximumDelayMs = options.retryMaximumDelayMs ?? 30_000;
    this.#retryableStatuses =
      options.retryableStatuses ?? DEFAULT_RETRYABLE_STATUSES;
    this.#now = options.now ?? Date.now;
    positiveInteger(
      this.#defaultTimeoutMs,
      this.#defaultTimeoutMs,
      this.#maximumTimeoutMs,
      "Default webhook timeoutMs",
    );
    nonNegativeInteger(this.#maximumRetries, 100, "Maximum webhook retries");
    positiveInteger(
      this.#maximumRequestBytes,
      this.#maximumRequestBytes,
      Number.MAX_SAFE_INTEGER,
      "Maximum webhook request bytes",
    );
    positiveInteger(
      this.#maximumResponseBytes,
      this.#maximumResponseBytes,
      Number.MAX_SAFE_INTEGER,
      "Maximum webhook response bytes",
    );
    nonNegativeInteger(
      this.#retryBaseDelayMs,
      Number.MAX_SAFE_INTEGER,
      "Webhook retry base delayMs",
    );
    nonNegativeInteger(
      this.#retryMaximumDelayMs,
      Number.MAX_SAFE_INTEGER,
      "Webhook maximum retry delayMs",
    );
  }

  async execute(
    context: StepExecutionContext & { step: WebhookStep },
  ): Promise<StepExecutionResult> {
    if (context.signal?.aborted) throw abortReason(context.signal);
    const url = new URL(context.step.url);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("Webhook URL must use HTTP or HTTPS");
    }
    if (url.username || url.password) {
      throw new Error("Webhook URL must not contain credentials");
    }
    const retries = context.step.retries ?? 0;
    nonNegativeInteger(retries, this.#maximumRetries, "Webhook retries");
    const timeoutMs = positiveInteger(
      context.step.timeoutMs,
      this.#defaultTimeoutMs,
      this.#maximumTimeoutMs,
      "Webhook timeoutMs",
    );
    const method = context.step.method ?? "POST";
    const maximumAttempts = retries + 1;
    const headers = new Headers(context.step.headers);
    if (context.step.idempotencyKey !== undefined) {
      headers.set("Idempotency-Key", context.step.idempotencyKey);
    } else {
      // The execution key distinguishes loop iterations and is stable when an
      // execution resumes; for a top-level step it is the step id.
      setHeader(
        headers,
        "Idempotency-Key",
        `${context.runId}:${context.executionKey ?? context.step.id}`,
      );
    }
    let body: string | undefined;
    if (context.step.body !== undefined && method === "GET") {
      throw new Error("GET webhook steps cannot include a body");
    }
    if (context.step.body !== undefined) {
      body = JSON.stringify(context.step.body);
      if (byteLength(body) > this.#maximumRequestBytes) {
        throw new Error(
          "Webhook request body exceeded the configured size limit",
        );
      }
      setHeader(headers, "Content-Type", "application/json");
    }

    for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
      await context.emit("webhook.attempt.started", {
        attempt,
        maximumAttempts,
        method,
      });
      if (!this.#allowUnsafeDestinations) {
        await this.#authorizeDestination!(url, {
          runId: context.runId,
          stepId: context.step.id,
          method,
          attempt,
          ...(context.signal ? { signal: context.signal } : {}),
        });
      }
      const operation = operationSignal(context.signal, timeoutMs);
      let response: Response;
      try {
        response = await this.#fetch(context.step.url, {
          method,
          headers,
          ...(body !== undefined ? { body } : {}),
          redirect: "manual",
          signal: operation.signal,
        });
      } catch {
        const timedOut = operation.didTimeOut();
        operation.dispose();
        if (context.signal?.aborted) throw abortReason(context.signal);
        const retry = attempt < maximumAttempts;
        if (!retry) {
          if (timedOut) throw new WebhookTimeoutError(timeoutMs, attempt);
          throw new WebhookNetworkError(attempt);
        }
        const delayMs = this.#retryDelay(attempt);
        await context.emit("webhook.retry.scheduled", {
          attempt,
          nextAttempt: attempt + 1,
          delayMs,
          reason: timedOut ? "timeout" : "network",
        });
        await this.#sleep(delayMs, context.signal);
        continue;
      }

      if (!response.ok) {
        operation.dispose();
        const retry =
          attempt < maximumAttempts &&
          this.#retryableStatuses.has(response.status);
        if (!retry) {
          await response.body?.cancel().catch(() => undefined);
          throw new WebhookHttpError(response.status, attempt);
        }
        const delayMs = responseDelayMs(
          response,
          this.#retryDelay(attempt),
          this.#retryMaximumDelayMs,
          this.#now,
        );
        await response.body?.cancel().catch(() => undefined);
        await context.emit("webhook.retry.scheduled", {
          attempt,
          nextAttempt: attempt + 1,
          delayMs,
          reason: "http-status",
          status: response.status,
        });
        await this.#sleep(delayMs, context.signal);
        continue;
      }

      let output: JsonValue | undefined;
      try {
        output = await raceWithSignal(
          () => readWebhookOutput(response, this.#maximumResponseBytes),
          operation.signal,
        );
      } catch (error) {
        const timedOut = operation.didTimeOut();
        operation.dispose();
        if (context.signal?.aborted) throw abortReason(context.signal);
        if (timedOut) {
          if (attempt >= maximumAttempts) {
            throw new WebhookTimeoutError(timeoutMs, attempt);
          }
          const delayMs = this.#retryDelay(attempt);
          await context.emit("webhook.retry.scheduled", {
            attempt,
            nextAttempt: attempt + 1,
            delayMs,
            reason: "timeout",
          });
          await this.#sleep(delayMs, context.signal);
          continue;
        }
        throw error;
      }
      operation.dispose();
      const patch = statePatch(context.step.outputVariable, output);
      await context.emit("webhook.attempt.completed", {
        attempt,
        method,
        status: response.status,
        hasOutput: output !== undefined,
      });
      return {
        ...(output !== undefined ? { output } : {}),
        ...(patch ? { statePatch: patch } : {}),
        metadata: {
          attempts: attempt,
          method,
          status: response.status,
          hasOutput: output !== undefined,
        },
      };
    }

    throw new Error("Webhook exhausted attempts without a result");
  }

  #retryDelay(failedAttempt: number): number {
    return Math.min(
      this.#retryBaseDelayMs * 2 ** (failedAttempt - 1),
      this.#retryMaximumDelayMs,
    );
  }
}

export class CodeStepExecutor implements StepExecutor<CodeStep> {
  readonly type = "code" as const;
  readonly #defaultTimeoutMs: number;
  readonly #maximumTimeoutMs: number;

  preflight(step: CodeStep, context: StepPreflightContext): string[] {
    const usesRunSandbox =
      step.sandbox === "run" ||
      (step.sandbox !== "step" && (step.workspaces?.length ?? 0) > 0);
    if (usesRunSandbox) {
      return context.runSandbox
        ? []
        : [`Code step ${step.id} requires a RunSandboxProvider.`];
    }
    return context.sandbox
      ? []
      : [`Code step ${step.id} requires a SandboxAdapter.`];
  }

  constructor(options: CodeStepExecutorOptions = {}) {
    this.#defaultTimeoutMs = options.defaultTimeoutMs ?? 60_000;
    this.#maximumTimeoutMs = options.maximumTimeoutMs ?? 900_000;
  }

  async execute(
    context: StepExecutionContext & { step: CodeStep },
  ): Promise<StepExecutionResult> {
    const usesRunSandbox =
      context.step.sandbox === "run" ||
      (context.step.sandbox !== "step" &&
        (context.step.workspaces?.length ?? 0) > 0);
    if (usesRunSandbox) return this.#executeInRunSandbox(context);
    if (!context.sandbox) {
      throw new Error(`Code step ${context.step.id} requires a SandboxAdapter`);
    }
    const sandbox = context.sandbox;
    if (context.signal?.aborted) throw abortReason(context.signal);
    const timeoutMs = positiveInteger(
      context.step.timeoutMs,
      this.#defaultTimeoutMs,
      this.#maximumTimeoutMs,
      "Code timeoutMs",
    );
    await context.emit("code.execution.started", {
      language: context.step.language,
      timeoutMs,
      sandbox: "step",
    });
    const operation = operationSignal(context.signal, timeoutMs);
    let result;
    try {
      result = await raceWithSignal(
        () =>
          sandbox.execute(
            {
              runId: context.runId,
              stepId: context.step.id,
              language: context.step.language,
              code: context.step.code,
              variables: context.variables,
              ...(context.step.environment
                ? { environment: context.step.environment }
                : {}),
              timeoutMs,
            },
            { signal: operation.signal },
          ),
        operation.signal,
      );
    } catch (error) {
      if (operation.didTimeOut()) throw new SandboxTimeoutError(timeoutMs);
      throw error;
    } finally {
      operation.dispose();
    }

    await context.emit("code.execution.completed", {
      exitCode: result.exitCode,
      succeeded: result.exitCode === 0,
      artifactCount: result.artifacts?.length ?? 0,
      hasOutput: result.output !== undefined || result.stdout.length > 0,
    });
    if (result.exitCode !== 0) {
      throw new SandboxExecutionError(context.step.id, result.exitCode);
    }

    const output =
      result.output ?? (result.stdout.length > 0 ? result.stdout : undefined);
    const patch = statePatch(context.step.outputVariable, output);
    return {
      ...(output !== undefined ? { output } : {}),
      ...(patch ? { statePatch: patch } : {}),
      ...(result.artifacts ? { artifacts: result.artifacts } : {}),
      metadata: {
        exitCode: result.exitCode,
        stdoutBytes: byteLength(result.stdout),
        stderrBytes: byteLength(result.stderr),
        artifactCount: result.artifacts?.length ?? 0,
        hasOutput: output !== undefined,
      },
    };
  }

  /**
   * Execute inside the run-scoped sandbox shared with workspace tools. The
   * step sees its declared workspace mounts, and its command is admitted,
   * reported, and recorded like every other sandbox command.
   */
  async #executeInRunSandbox(
    context: StepExecutionContext & { step: CodeStep },
  ): Promise<StepExecutionResult> {
    if (!context.runSandbox) {
      throw new Error(
        `Code step ${context.step.id} requires the run sandbox; configure a RunSandboxProvider`,
      );
    }
    if (context.signal?.aborted) throw abortReason(context.signal);
    const available = new Set(
      (context.workspaces ?? []).map((workspace) => workspace.alias),
    );
    for (const alias of context.step.workspaces ?? []) {
      if (!available.has(alias)) {
        throw new Error(
          `Code step ${context.step.id} requires workspace ${alias}, which is not available for this run`,
        );
      }
    }
    const timeoutMs = positiveInteger(
      context.step.timeoutMs,
      this.#defaultTimeoutMs,
      this.#maximumTimeoutMs,
      "Code timeoutMs",
    );
    await context.emit("code.execution.started", {
      language: context.step.language,
      timeoutMs,
      sandbox: "run",
      workspaces: [...(context.step.workspaces ?? [])],
    });
    // A code command changes workspaces in ways that cannot be judged safe
    // to repeat. When the run waits for its host on failures (`onFailure:
    // pause`, the default) and the previous attempt stopped while this code
    // ran, pause once so the host can inspect (or restart from the previous
    // step); the next resume runs it again. Under `fail` it runs again.
    const reportInterruption =
      context.policies?.onFailure !== "fail" && context.checkpoint != null;
    const saved = context.resume?.continuation;
    const ownSaved =
      saved?.type === "code" && saved.stepId === context.step.id
        ? saved.phase
        : undefined;
    if (reportInterruption && ownSaved === "started") {
      await context.checkpoint!({
        state: { ...context.variables },
        continuation: {
          type: "code",
          stepId: context.step.id,
          phase: "reported",
        },
      });
      throw createErrorSuspension({
        error: {
          code: "STEP_INTERRUPTED_IN_DOUBT",
          message: `Code step ${context.step.id} was interrupted while it ran in the run sandbox; its workspace changes may be partly applied. Inspect the workspace, then resume to run it again, or restart the run from the previous step.`,
          retryable: true,
        },
        stepId: context.step.id,
      });
    }
    if (reportInterruption) {
      await context.checkpoint!({
        state: { ...context.variables },
        continuation: {
          type: "code",
          stepId: context.step.id,
          phase: "started",
        },
      });
    }
    const session = await context.runSandbox();
    let result;
    try {
      result = await session.execute({
        stepId: context.step.id,
        kind: "code",
        name: context.step.id,
        ...(context.step.mcpTools?.length
          ? {
              mcp: {
                tools: context.step.mcpTools,
                variables: context.variables,
              },
            }
          : {}),
        arguments: {
          language: context.step.language,
          code: context.step.code,
          variables: { ...context.variables },
          ...(context.step.environment
            ? { environment: context.step.environment }
            : {}),
          timeoutMs,
          workspaces: [...(context.step.workspaces ?? [])],
        },
        ...(context.signal ? { signal: context.signal } : {}),
      });
    } catch (error) {
      if ((error as { code?: unknown }).code === "sandbox_command_timeout") {
        throw new SandboxTimeoutError(timeoutMs);
      }
      const limit = (
        error as {
          limit?: { name?: unknown; used?: unknown; value?: unknown };
        }
      ).limit;
      if (
        typeof limit?.name === "string" &&
        typeof limit.used === "number" &&
        typeof limit.value === "number"
      ) {
        // A sandbox usage limit suspends the run until the host grants more.
        throw createLimitSuspension({
          limit: limit.name,
          used: limit.used,
          value: limit.value,
          stepId: context.step.id,
        });
      }
      throw error;
    }
    const { record } = result;
    const notPersisted = result.notPersisted?.length
      ? (JSON.parse(JSON.stringify(result.notPersisted)) as JsonValue)
      : undefined;
    await context.emit("code.execution.completed", {
      exitCode: record.exitCode,
      succeeded: record.exitCode === 0,
      artifactCount: result.artifacts?.length ?? 0,
      hasOutput: result.output !== undefined,
      sandbox: "run",
      commandId: record.id,
    });
    if (notPersisted !== undefined) {
      await context.emit("diagnostic", {
        code: "WORKSPACE_CHANGES_NOT_SAVED",
        message: `Code step ${context.step.id} changed workspace files that were not saved.`,
        notPersisted,
      });
    }
    if (record.exitCode !== 0) {
      throw new SandboxExecutionError(context.step.id, record.exitCode);
    }
    const output = result.output;
    const patch = statePatch(context.step.outputVariable, output);
    return {
      ...(output !== undefined ? { output } : {}),
      ...(patch ? { statePatch: patch } : {}),
      ...(result.artifacts ? { artifacts: result.artifacts } : {}),
      metadata: {
        exitCode: record.exitCode,
        stdoutBytes: record.stdoutBytes,
        stderrBytes: record.stderrBytes,
        artifactCount: result.artifacts?.length ?? 0,
        hasOutput: output !== undefined,
        sandbox: "run",
        command: JSON.parse(JSON.stringify(record)) as JsonValue,
        ...(notPersisted !== undefined ? { notPersisted } : {}),
      },
    };
  }
}
export { DecisionStepExecutor } from "./decision.js";
