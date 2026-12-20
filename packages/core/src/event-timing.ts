import type { RunEvent, JsonObject } from "@clearideas/agent-runtime-contracts";

// One instance per attempt. Use existing timestamps so observation never
// advances a host clock or changes the durable id sequence.
export class EventTiming {
  sequence = 0;
  readonly #starts = new Map<string, number>();
  readonly #requests = new Map<string, string>();

  annotate(event: RunEvent) {
    const { type, stepPath: path = "", data = {} } = event;
    if (type === "model.warning") {
      event.data = {
        code: [
          "UNSUPPORTED_SETTING",
          "MODEL_COMPATIBILITY_WARNING",
          "DEPRECATED_FEATURE",
          "PROVIDER_WARNING",
        ].includes(String(data.code))
          ? String(data.code)
          : "PROVIDER_WARNING",
        ...(typeof data.feature === "string" &&
        [
          "temperature",
          "topP",
          "topK",
          "logprobs",
          "maxOutputTokens",
          "tools",
          "toolChoice",
          "seed",
          "responseFormat",
          "stopSequences",
          "presencePenalty",
          "frequencyPenalty",
        ].includes(data.feature)
          ? { feature: data.feature }
          : {}),
      };
    }
    if (
      (!type.startsWith("model.") && !type.startsWith("step.")) ||
      type.endsWith(".delta")
    )
      return;
    const now = Date.parse(event.timestamp);
    const fields: JsonObject = {};
    const tool = type.startsWith("model.tool.");
    const key = JSON.stringify([
      path,
      tool ? "tool" : type.startsWith("step.") ? "step" : "model",
      tool ? data.toolCallId : null,
    ]);
    if (type === "model.started") this.#requests.set(path, event.id);
    const requestId = this.#requests.get(path);
    if (
      requestId &&
      type.startsWith("model.") &&
      !type.endsWith(".delta") &&
      data.source !== "host"
    )
      fields.requestId = requestId;
    if (["model.started", "step.started", "model.tool.started"].includes(type))
      this.#starts.set(key, now);
    if (type === "model.tool.completed")
      fields.outcome = data.rejected
        ? "rejected"
        : data.failed
          ? "failed"
          : "success";
    const finish = (k: string, name: string) => {
      const start = this.#starts.get(k);
      if (start !== undefined && Number.isFinite(now - start))
        fields[name] = Math.max(0, now - start);
      this.#starts.delete(k);
    };
    if (type === "model.completed" || type === "model.retry")
      finish(key, "latencyMs");
    if (
      type === "model.tool.completed" ||
      type === "step.completed" ||
      type === "step.failed" ||
      type === "step.skipped"
    )
      finish(key, "durationMs");
    if (
      type === "step.failed" &&
      requestId &&
      this.#starts.has(JSON.stringify([path, "model", null]))
    ) {
      fields.requestId = requestId;
      finish(JSON.stringify([path, "model", null]), "latencyMs");
    }
    if (
      type === "step.completed" ||
      type === "step.failed" ||
      type === "step.skipped"
    )
      this.#requests.delete(path);
    if (Object.keys(fields).length) event.data = { ...event.data, ...fields };
  }
}
