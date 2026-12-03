import { expect, it, vi, afterEach } from "vitest";
import {
  createAgentRuntime,
  defineAgent,
  parseAgentRuntimeConfig,
  RunSuspendedError,
  type DecisionAdapter,
  type DecisionQuestion,
} from "./index.js";
const step = {
  id: "classify",
  type: "decision",
  question: { type: "boolean", instructions: "Is this actionable?" },
  input: { fromVariable: "ticket" },
  decisionModel: { ref: "triage" },
  outputVariable: "answer",
} as const;
const manifest = defineAgent({
  schemaVersion: "1.0",
  id: "decisions",
  steps: [step],
  variables: [{ key: "ticket", type: "string", value: "Review the invoice." }],
});
afterEach(() => vi.unstubAllGlobals());

it.each(["openai", "typesafe"] as const)(
  "uses the direct %s transport and records usage",
  async (provider) => {
    let endpoint = "";
    const post = vi.fn(async (url: string, init: RequestInit) => {
      endpoint = url;
      const body = JSON.parse(String(init.body));
      const luna = provider === "openai";
      expect(new Headers(init.headers).get("authorization")).toBe(
        "Bearer fixture-key",
      );
      expect(luna ? body.questions[0].type : body.questions.decision.type).toBe(
        luna ? "predicate" : "noul",
      );
      expect(luna ? body.input[0].content[0].text : body.state).toBe(
        "Review the invoice.",
      );
      return Response.json(
        {
          model: "resolved-version",
          usage: { input_tokens: 8, output_tokens: 2 },
          answers: luna
            ? [{ type: "predicate", name: "decision", probability: 0.92 }]
            : { decision: { type: "noul", noul: 0.92 } },
        },
        { headers: { "x-request-id": "fixture-request" } },
      );
    });
    vi.stubGlobal("fetch", post);
    vi.stubEnv(
      provider === "openai" ? "OPENAI_API_KEY" : "TYPESAFE_AI_API_KEY",
      "fixture-key",
    );
    try {
      const config = parseAgentRuntimeConfig({
        version: "1.0",
        decisionModels: {
          triage: {
            provider,
            model: provider === "openai" ? "gpt-6-luna" : "jev-latest",
          },
        },
      });
      const result = await createAgentRuntime({ manifest, config }).run({
        manifest,
      });
      expect(endpoint).toBe(
        provider === "openai"
          ? "https://api.openai.com/v1/decisions"
          : "https://api.typesafe.ai/v1/systemone",
      );
      expect(result.state.answer).toEqual({
        type: "boolean",
        probabilityTrue: 0.92,
      });
      expect(result.usage?.totalTokens).toBe(10);
      expect(result.stepResults[0]?.metadata).toMatchObject({
        provider,
        model: "resolved-version",
      });
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

it.each(["openai", "typesafe"] as const)(
  "preserves %s choice and score distributions",
  async (provider) => {
    const luna = provider === "openai";
    const criteria = { low: "Small impact", high: "Large impact" };
    const questions: DecisionQuestion[] = [
      { type: "choice", instructions: "Select impact", criteria },
      {
        type: "score",
        instructions: "Score impact",
        criteria: Object.values(criteria),
      },
    ];
    const wire = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const q = luna ? body.questions[0] : body.questions.decision;
      const choice = q.type === "choice";
      const keys = choice ? ["low", "high"] : [0, 1];
      const probabilities = Object.fromEntries(
        keys.map((key, i) => [key, i === 0 ? 0.25 : 0.75]),
      );
      if (luna)
        expect(
          q[choice ? "choices" : "levels"].map(
            (v: { description: string }) => v.description,
          ),
        ).toEqual(Object.values(criteria));
      else
        expect(q.criteria).toEqual(choice ? criteria : Object.values(criteria));
      const answer = {
        type: q.type,
        [q.type]: choice ? "high" : 0.75,
        confidence: 0.66,
        probabilities: luna
          ? keys.map((key) => ({ value: key, probability: probabilities[key] }))
          : probabilities,
      };
      return Response.json({
        usage: { input_tokens: 8, output_tokens: 2 },
        answers: luna
          ? [{ ...answer, name: "decision" }]
          : { decision: answer },
      });
    });
    vi.stubGlobal("fetch", wire);
    vi.stubEnv(luna ? "OPENAI_API_KEY" : "TYPESAFE_AI_API_KEY", "fixture-key");
    try {
      const workflow = defineAgent({
        ...manifest,
        steps: questions.map((question) => ({
          ...step,
          id: question.type,
          outputVariable: question.type,
          question,
        })),
      });
      const config = parseAgentRuntimeConfig({
        version: "1.0",
        decisionModels: {
          triage: { provider, model: luna ? "gpt-6-luna" : "jev-latest" },
        },
      });
      const result = await createAgentRuntime({
        manifest: workflow,
        config,
      }).run({ manifest: workflow });
      expect(result.state.choice).toEqual({
        type: "choice",
        choice: "high",
        probabilities: { low: 0.25, high: 0.75 },
      });
      expect(result.state.score).toEqual({
        type: "score",
        score: 0.75,
        probabilities: { "0": 0.25, "1": 0.75 },
      });
      expect(
        result.stepResults.map((s) => s.metadata?.providerConfidence),
      ).toEqual([0.66, 0.66]);
      expect(result.usage?.totalTokens).toBe(20);
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

it("rejects an unknown nested binding before contacting a provider", async () => {
  const decide = vi.fn();
  const workflow = defineAgent({
    ...manifest,
    steps: [
      step,
      {
        id: "each",
        type: "loop",
        loop: { source: "tickets" },
        steps: [{ ...step, id: "unavailable", decisionModel: { ref: "jev" } }],
      },
    ],
  });
  const runner = createAgentRuntime({
    manifest: workflow,
    decisions: { has: (ref) => ref === "triage", decide },
  });
  await expect(runner.preflight(workflow)).rejects.toThrow(
    /Unknown decision model binding "jev"/,
  );
  expect(decide).not.toHaveBeenCalled();
});

it("resumes from the saved decision and preserves the budget", async () => {
  const both = defineAgent({
    ...manifest,
    steps: [
      step,
      { ...step, id: "second", when: "answer.probabilityTrue >= 0.8" },
    ],
  });
  const decide = vi.fn<DecisionAdapter["decide"]>(async () => ({
    provider: "fixture",
    model: "test",
    answer: { type: "boolean", probabilityTrue: 1 },
    usage: { totalTokens: 4 },
  }));
  const runner = createAgentRuntime({
    manifest: both,
    decisions: { has: () => true, decide },
  });
  await expect(
    runner.run({
      runId: "resume",
      manifest: both,
      limits: { maxTotalTokens: 4 },
    }),
  ).rejects.toBeInstanceOf(RunSuspendedError);
  const result = await runner.run({
    runId: "resume",
    manifest: both,
    resume: true,
    limits: { maxTotalTokens: 12 },
  });
  expect(result.usage?.totalTokens).toBe(8);
  expect(result.stepResults.map((s) => s.stepId)).toEqual([
    "classify",
    "second",
  ]);
  expect(decide).toHaveBeenCalledTimes(2);
});
