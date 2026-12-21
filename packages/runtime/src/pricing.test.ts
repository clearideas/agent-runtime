import { expect, it } from "vitest";
import { parseAgentRuntimeConfig } from "./config.js";
import { priceModelResult } from "./providers.js";
const rates = {
  currency: "USD",
  inputPerMillion: 2,
  outputPerMillion: 8,
  cachedInputPerMillion: 1,
  cacheWritePerMillion: 4,
};
const model = { provider: "openai", model: "example", pricing: rates };
const config = (pricing: unknown) =>
  parseAgentRuntimeConfig({
    version: "1.0",
    models: { primary: model, secondary: { ...model, pricing } },
  });
it("validates host prices", () => {
  expect(config(rates).models.primary?.pricing).toEqual(rates);
  for (const change of [
    { currency: "EUR" },
    { currency: "usd" },
    { inputPerMillion: -1 },
    { outputPerMillion: Infinity },
  ])
    expect(() => config({ ...rates, ...change })).toThrow();
});
it("prices cache subsets once and skips unknowns", () => {
  const price = (usage: Record<string, number>) =>
    priceModelResult(
      {
        transcript: [
          {
            type: "message",
            id: "id",
            createdAt: new Date().toISOString(),
            content: [],
            usage,
          },
        ],
      },
      rates,
    ).transcript[0]?.usage;
  const usage = {
    inputTokens: 100,
    outputTokens: 20,
    cachedInputTokens: 30,
    cacheWriteTokens: 10,
    reasoningTokens: 5,
  };
  expect(price(usage)).toMatchObject({
    estimatedCost: 350 / 1e6,
    metadata: { currency: "USD", costSource: "profile" },
  });
  expect(price({ ...usage, estimatedCost: 0 })?.estimatedCost).toBe(0);
  expect(price({ totalTokens: 100 })?.estimatedCost).toBeUndefined();
  expect(price({ ...usage, inputTokens: 10 })?.estimatedCost).toBeUndefined();
});
