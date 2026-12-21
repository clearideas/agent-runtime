import type {
  JsonObject,
  ModelUsage,
  RunCheckpoint,
  RunEvent,
} from "@clearideas/agent-runtime-contracts";
import type { RunRecord } from "./ports/index.js";

const fields = [
  "requestId",
  "model",
  "provider",
  "purpose",
  "toolName",
  "outcome",
  "errorCode",
  "code",
  "feature",
  "strategy",
  "scope",
  "reason",
  "kind",
  "latencyMs",
  "durationMs",
  "attempt",
  "delayMs",
  "maxAttempts",
  "bytesBefore",
  "bytesAfter",
] as const;
const tokens = [
  "inputTokens",
  "outputTokens",
  "cachedInputTokens",
  "cacheWriteTokens",
  "reasoningTokens",
  "totalTokens",
] as const;
const visible =
  /^(?:run|step|loop|model|context|sub-run|approval|sandbox|code|workspace|webhook|artifact|checkpoint)\.[a-z.-]+$|^diagnostic$/u;

/** Reconstruct one run without copying prompts, reasoning, tool arguments or results. */
export function inspectExecution(
  run: Pick<RunRecord, "runId" | "status" | "attempt">,
  events: readonly RunEvent[],
  checkpoint?: RunCheckpoint | null,
) {
  const ordered = events
    .filter((e) => e.runId === run.runId)
    .sort(
      (a, b) => (a.attempt ?? 1) - (b.attempt ?? 1) || a.sequence - b.sequence,
    );
  const trajectory: JsonObject[] = [];
  const seen = new Set<string>();
  const measurements: ModelUsage[] = [];
  let steps = 0,
    requests = 0,
    retries = 0,
    tools = 0,
    warnings = 0,
    reductions = 0,
    host = 0;
  for (const event of ordered) {
    const {
      type,
      attempt = 1,
      sequence,
      data = {},
      stepPath,
      stepId,
      timestamp,
    } = event;
    const key = attempt + "/" + sequence;
    if (seen.has(key) || !visible.test(type) || type.endsWith(".delta"))
      continue;
    seen.add(key);
    const row: JsonObject = {
      attempt,
      sequence,
      timestamp,
      type,
      ...(stepPath || stepId ? { stepPath: stepPath ?? stepId! } : {}),
    };
    for (const field of fields) {
      const value = data[field];
      if (
        typeof value === "number" ||
        (typeof value === "string" && /^[a-zA-Z0-9_./:@-]{1,160}$/u.test(value))
      )
        row[field === "attempt" ? "retryAttempt" : field] = value;
    }
    if (type === "step.started") steps++;
    if (type === "model.started") requests++;
    if (type === "model.retry") retries++;
    if (type === "model.tool.completed") tools++;
    if (type === "model.warning") warnings++;
    if (type === "context.reduced") reductions++;
    if (type === "model.usage" && data.usage) {
      const usage = data.usage as ModelUsage;
      measurements.push(usage);
      if (data.source === "host") host++;
      for (const field of [...tokens, "estimatedCost"] as const)
        if (typeof usage[field] === "number") row[field] = usage[field]!;
    }
    trajectory.push(row);
  }
  const ledger = checkpoint?.ledger;
  const complete =
    trajectory[0]?.type === "run.started" &&
    trajectory.at(-1)?.type === "run." + run.status &&
    trajectory.at(-1)?.attempt === (run.attempt ?? 1);
  const usage: JsonObject = {};
  const fallback = measurements.length === 0 && !ledger?.inherited;
  if (fallback)
    for (const item of [
      ...(checkpoint?.transcript ?? []),
      ...(checkpoint?.activeStepTranscript ?? []),
    ])
      if (item.usage) measurements.push(item.usage);
  const currencies = new Set<string>();
  let priced = 0,
    cost = 0;
  for (const item of measurements) {
    for (const field of tokens) {
      const n =
        item[field] ??
        (field === "totalTokens" &&
        item.inputTokens != null &&
        item.outputTokens != null
          ? item.inputTokens + item.outputTokens
          : undefined);
      if (typeof n === "number") usage[field] = Number(usage[field] ?? 0) + n;
    }
    if (item.metadata?.estimated === true) usage.estimated = true;
    if (typeof item.estimatedCost === "number") {
      const currency = item.metadata?.currency;
      currencies.add(
        typeof currency === "string" && /^[A-Z]{3}$/u.test(currency)
          ? currency
          : "",
      );
      priced++;
      cost += item.estimatedCost;
    }
  }
  if (currencies.size === 1) {
    usage.estimatedCost = cost;
    const [currency] = currencies;
    if (currency) usage.currency = currency;
  }
  usage.costStatus =
    usage.estimatedCost == null
      ? "unknown"
      : !complete || priced < Math.max(measurements.length, requests + host)
        ? "partial"
        : "estimated";
  const summary = {
    runId: run.runId,
    status: run.status,
    attempts: run.attempt ?? 1,
    events: !trajectory.length
      ? "unavailable"
      : complete
        ? "recorded"
        : "partial",
    steps: trajectory.length ? steps : (checkpoint?.stepResults.length ?? 0),
    requests,
    retries,
    tools,
    warnings,
    reductions,
    ...(ledger
      ? { activeMs: ledger.activeMs, committedTokens: ledger.tokens }
      : {}),
    usage,
  };
  return { summary, trajectory };
}
