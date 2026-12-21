import test from "node:test";
import assert from "node:assert/strict";
import { executionView } from "../public/assets/lib/inspector.js";
test("shows partial costs and scripted estimates without retaining content", () => {
  const view = executionView();
  for (const type of [
    "model.started",
    "model.retry",
    "model.started",
    "model.usage",
  ])
    view.add({
      type,
      data: {
        message: "private",
        usage: {
          totalTokens: 12,
          estimatedCost: 0.25,
          metadata: { currency: "USD" },
        },
      },
    });
  assert.equal(view.stats.retries, 1);
  assert.match(view.costLabel("live"), /Partial estimate/);
  assert.match(view.costLabel("scripted"), /no spend/);
  assert.ok(!JSON.stringify(view.rows).includes("private"));
});
