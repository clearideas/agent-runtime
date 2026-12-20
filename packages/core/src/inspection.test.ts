import { expect, it } from "vitest";
import type { RunEvent } from "@clearideas/agent-runtime-contracts";
import { inspectExecution } from "./inspection.js";
import { EventTiming } from "./event-timing.js";
const event = (
  sequence: number,
  type: string,
  data: RunEvent["data"] = {},
  attempt = 1,
): RunEvent => ({
  runId: "sample",
  id: "evt" + sequence,
  sequence,
  type,
  data,
  attempt,
  stepPath: "work",
  timestamp: new Date(sequence * 20).toISOString(),
});
it("correlates retries and projects only safe fields across attempts", () => {
  const timer = new EventTiming();
  const events = [
    event(1, "run.started"),
    event(2, "model.started"),
    event(3, "model.retry", { reason: "retryable-error", message: "hidden" }),
    event(4, "run.suspended"),
    event(1, "run.resumed", {}, 2),
    event(2, "model.started", {}, 2),
    event(3, "model.reasoning.delta", { text: "hidden" }, 2),
    event(
      4,
      "model.warning",
      { code: "UNSUPPORTED_SETTING", details: "hidden" },
      2,
    ),
    event(5, "model.completed", { usage: { totalTokens: 10 } }, 2),
    event(
      6,
      "model.usage",
      {
        usage: {
          inputTokens: 8,
          outputTokens: 2,
          estimatedCost: 0.1,
          metadata: { currency: "USD", raw: "hidden" },
        },
      },
      2,
    ),
    event(7, "run.completed", {}, 2),
  ];
  for (const e of events) timer.annotate(e);
  expect(events[2]?.data).toMatchObject({ latencyMs: 20, requestId: "evt2" });
  const report = inspectExecution(
    { runId: "sample", attempt: 2, status: "completed" },
    [
      ...events.reverse(),
      ...events,
      { ...event(1, "run.started"), runId: "hidden" },
    ],
  );
  expect(report.trajectory).toHaveLength(10);
  expect(report.trajectory[0]?.type).toBe("run.started");
  expect(report.summary).toMatchObject({
    requests: 2,
    retries: 1,
    warnings: 1,
    usage: {
      totalTokens: 10,
      currency: "USD",
      estimatedCost: 0.1,
      costStatus: "partial",
    },
  });
  expect(JSON.stringify(report)).not.toContain("hidden");
  expect(
    inspectExecution({ runId: "sample", status: "completed" }, []).summary,
  ).toMatchObject({ events: "unavailable", usage: { costStatus: "unknown" } });
});
