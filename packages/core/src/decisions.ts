import type {
  DecisionQuestion,
  JsonValue,
  ModelUsage,
} from "@clearideas/agent-runtime-contracts";

export type DecisionAnswer =
  | { type: "choice"; choice: string; probabilities: Record<string, number> }
  | { type: "score"; score: number; probabilities: Record<string, number> }
  | { type: "boolean"; probabilityTrue: number };

export interface DecisionAdapter {
  has(ref: string): boolean;
  decide(request: {
    ref: string;
    input: JsonValue;
    question: DecisionQuestion;
    signal?: AbortSignal | undefined;
  }): Promise<{
    answer: DecisionAnswer;
    provider: string;
    model: string;
    requestId?: string;
    providerConfidence?: number;
    usage?: ModelUsage;
  }>;
}

export function validateDecisionAnswer(
  question: DecisionQuestion,
  answer: DecisionAnswer,
): void {
  if (answer.type !== question.type)
    throw new Error("Unexpected decision answer type.");
  const probability = (p: number) => Number.isFinite(p) && p >= 0 && p <= 1;
  if (answer.type === "boolean") {
    if (!probability(answer.probabilityTrue))
      throw new Error("Invalid boolean probability.");
    return;
  }
  if (question.type === "boolean")
    throw new Error("Expected a boolean decision answer.");
  const keys = Object.keys(question.criteria);
  const probabilities = answer.probabilities;
  if (
    !probabilities ||
    Array.isArray(probabilities) ||
    Object.keys(probabilities).length !== keys.length ||
    keys.some(
      (k) =>
        !Object.hasOwn(probabilities, k) || !probability(probabilities[k]!),
    )
  )
    throw new Error("Invalid decision distribution.");
  const total = Object.values(probabilities).reduce((a, b) => a + b, 0);
  // The native APIs round individual probabilities to two decimal places.
  if (Math.abs(total - 1) > 0.005 * keys.length + 1e-8)
    throw new Error("Decision probabilities do not sum to one.");
  if (
    answer.type === "choice" &&
    (!Object.hasOwn(probabilities, answer.choice) ||
      probabilities[answer.choice] !==
        Math.max(...Object.values(probabilities)))
  )
    throw new Error("Invalid selected choice.");
  if (
    answer.type === "score" &&
    (!Number.isFinite(answer.score) ||
      answer.score < 0 ||
      answer.score > keys.length - 1 ||
      Math.abs(
        answer.score -
          keys.reduce((sum, k) => sum + Number(k) * probabilities[k]!, 0),
      ) >
        0.005 * (1 + (keys.length * (keys.length - 1)) / 2) + 1e-8)
  )
    throw new Error("Invalid rubric score.");
}
