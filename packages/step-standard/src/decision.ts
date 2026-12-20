import type { DecisionStep } from "@clearideas/agent-runtime-contracts";
import {
  getVariableAtPath,
  RunSuspendedError,
  validateDecisionAnswer,
  type StepExecutor,
  type StepExecutionContext,
  type StepPreflightContext,
  type StepExecutionResult,
} from "@clearideas/agent-runtime-core";

export class DecisionStepExecutor implements StepExecutor<DecisionStep> {
  readonly type = "decision";
  preflight(step: DecisionStep, context: StepPreflightContext) {
    return context.decisions?.has(step.decisionModel.ref)
      ? []
      : [
          `Unknown decision model binding "${step.decisionModel.ref}" for step ${step.id}.`,
        ];
  }
  async execute(
    context: StepExecutionContext & { step: DecisionStep },
  ): Promise<StepExecutionResult> {
    const { step, decisions, tokenBudget } = context;
    const ref = step.decisionModel.ref;
    if (!decisions?.has(ref))
      throw new Error(`Unknown decision model binding "${ref}".`);
    const input =
      "fromVariable" in step.input
        ? getVariableAtPath(context.variables, step.input.fromVariable)
        : step.input.literal;
    if (input === undefined)
      throw new Error("Decision input variable is missing.");
    if (tokenBudget && tokenBudget.consumedTokens >= tokenBudget.maxTotalTokens)
      throw new RunSuspendedError("token-budget", {
        maxTotalTokens: tokenBudget.maxTotalTokens,
        consumedTokens: tokenBudget.consumedTokens,
        stepId: step.id,
      });
    await context.emit("model.started", {
      purpose: "decision",
      model: "ref/" + ref,
    });
    const started = Date.now();
    const result = await decisions.decide({
      ref,
      input,
      question: step.question,
      signal: context.signal,
    });
    tokenBudget?.consume(result.usage ?? {});
    validateDecisionAnswer(step.question, result.answer);
    await context.emit("model.completed", {
      purpose: "decision",
      provider: result.provider,
      model: result.model,
    });
    if (result.usage)
      await context.emit("model.usage", {
        purpose: "decision",
        usage: JSON.parse(JSON.stringify(result.usage)),
      });
    const metadata = {
      provider: result.provider,
      model: result.model,
      ref,
      durationMs: Date.now() - started,
      ...(result.requestId ? { requestId: result.requestId } : {}),
      ...(result.providerConfidence === undefined
        ? {}
        : { providerConfidence: result.providerConfidence }),
    };
    return {
      output: result.answer,
      ...(step.outputVariable
        ? { statePatch: { set: { [step.outputVariable]: result.answer } } }
        : {}),
      metadata,
      transcript: [
        {
          id: crypto.randomUUID(),
          type: "decision",
          content: [],
          createdAt: new Date().toISOString(),
          metadata,
          ...(result.usage ? { usage: result.usage } : {}),
        },
      ],
    };
  }
}
