import { experimental_decide } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import type {
  DecisionAdapter,
  DecisionAnswer,
} from "@clearideas/agent-runtime-core";
import type { AgentRuntimeConfig } from "./config.js";
import {
  resolveEnvironmentReference,
  type ValueResolutionContext,
} from "./values.js";

export function configuredDecisions(
  bindings: NonNullable<AgentRuntimeConfig["decisionModels"]>,
  context: ValueResolutionContext,
): DecisionAdapter {
  return {
    has: (ref) => Object.hasOwn(bindings, ref),
    async decide({ ref, input, question, signal }) {
      const binding = Object.hasOwn(bindings, ref) && bindings[ref];
      if (!binding) throw new Error(`Unknown decision model binding "${ref}".`);
      const key = resolveEnvironmentReference(
        {
          env:
            binding.provider === "openai"
              ? "OPENAI_API_KEY"
              : "TYPESAFE_AI_API_KEY",
        },
        context,
      );
      const model =
        binding.provider === "openai"
          ? createOpenAI({
              apiKey: key,
              baseURL: "https://api.openai.com/v1",
            }).decisionModel(binding.model)
          : (await import("@ai-sdk/typesafe-ai"))
              .createTypeSafeAi({
                apiKey: key,
                baseURL: "https://api.typesafe.ai/v1",
              })
              .decisionModel(binding.model);
      const result = await experimental_decide({
        model,
        state:
          typeof input === "string" ? input : [{ type: "json", value: input }],
        questions: { decision: question },
        maxRetries: 0,
        ...(signal ? { abortSignal: signal } : {}),
      });
      const raw = result.answers.decision;
      let answer: DecisionAnswer;
      if (raw.type === "boolean")
        answer = { type: "boolean", probabilityTrue: raw.probability };
      else if (raw.probabilities)
        answer =
          raw.type === "choice"
            ? {
                type: "choice",
                choice: raw.choice,
                probabilities: raw.probabilities,
              }
            : {
                type: "score",
                score: raw.score,
                probabilities: raw.probabilities,
              };
      else throw new Error("Decision provider omitted its distribution.");
      const nativeConfidence =
        result.providerMetadata?.[binding.provider]?.confidence;
      const confidence =
        nativeConfidence &&
        typeof nativeConfidence === "object" &&
        "decision" in nativeConfidence
          ? nativeConfidence.decision
          : undefined;
      const requestId = result.response.headers?.["x-request-id"];
      return {
        answer,
        provider: binding.provider,
        model: result.response.modelId,
        ...(requestId ? { requestId } : {}),
        ...(typeof confidence === "number" && Number.isFinite(confidence)
          ? { providerConfidence: confidence }
          : {}),
        usage: Object.fromEntries(
          Object.entries(result.usage).filter(([, v]) => v !== undefined),
        ),
      };
    },
  };
}
