import assert from "node:assert/strict";
import test from "node:test";
import { startShowcase, runDemo, resultOf } from "./helpers.ts";

test("ticket decisions route both teams and send an ambiguous winner to review", async (context) => {
  const { baseURL } = await startShowcase(context);
  const url = baseURL + "/api/demos/decisions";
  const { samples } = await (await fetch(url)).json();
  for (const [i, stepId] of [
    "billing-handoff",
    "technical-handoff",
    "manual-review",
  ].entries()) {
    const result = resultOf(
      await runDemo(baseURL, "decisions", {
        mode: "scripted",
        options: { ticket: samples[i].text },
      }),
    );
    assert.deepEqual(
      result.state.route.probabilities,
      samples[i].probabilities,
    );
    assert.deepEqual(
      result.stepResults.map((s: { stepId: string }) => s.stepId),
      ["classify", stepId],
    );
    assert.equal(result.usage.totalTokens, 0);
  }
});
