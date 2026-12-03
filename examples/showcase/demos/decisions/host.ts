import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  createAgentRuntime,
  FileAgentManifestSource,
  loadAgentRuntimeConfig,
  type DecisionAdapter,
} from "@clearideas/agent-runtime";
import type { ShowcaseDemo } from "../../lib/demo.ts";
import { summarizeResult, toJson } from "../../lib/host-kit.ts";

const directory = fileURLToPath(new URL(".", import.meta.url));
const manifest = await new FileAgentManifestSource(
  directory,
  "agent.yaml",
).loadManifest();
const samples: {
  title: string;
  text: string;
  probabilities: Record<string, number>;
}[] = JSON.parse(
  await readFile(new URL("./samples.json", import.meta.url), "utf8"),
);
const provider = process.env.SHOWCASE_DECISION_PROVIDER ?? "openai";
if (!["openai", "typesafe"].includes(provider))
  throw new Error("Unknown SHOWCASE_DECISION_PROVIDER.");
const configName =
  provider === "typesafe" ? "jev.config.yaml" : "runtime.config.yaml";
const config = await loadAgentRuntimeConfig(
  fileURLToPath(new URL(configName, import.meta.url)),
);
const binding = config.decisionModels!.triage!;
const scripted: DecisionAdapter = {
  has: (ref) => ref === "triage",
  async decide({ input }) {
    const probabilities = samples.find((s) => s.text === input)
      ?.probabilities ?? { billing: 0.25, technical: 0.25, review: 0.5 };
    const choice = Object.keys(probabilities).reduce((best, key) =>
      probabilities[key]! > probabilities[best]! ? key : best,
    );
    return {
      provider: "fixture",
      model: "ticket-samples",
      answer: { type: "choice", choice, probabilities },
      usage: { totalTokens: 0 },
    };
  },
};
const liveEnabled = (isolated: boolean) =>
  isolated &&
  Boolean(
    process.env[
      provider === "typesafe" ? "TYPESAFE_AI_API_KEY" : "OPENAI_API_KEY"
    ],
  );
export const decisions: ShowcaseDemo = {
  id: "decisions",
  title: "Route a support ticket",
  summary:
    "See a decision's probabilities select a team or send a ticket to review.",
  tagline: "Decisions",
  features: ["Decision step", "Probabilities", "Conditional routing"],
  sources: [
    {
      path: "demos/decisions/agent.yaml",
      language: "yaml",
      caption: "Choice criteria and the three conditional handoffs.",
    },
    {
      path: "demos/decisions/" + configName,
      language: "yaml",
      caption: "The host's decision binding.",
    },
    {
      path: "demos/decisions/host.ts",
      language: "typescript",
      caption: "The scripted and live adapters and local queue handoff.",
    },
  ],
  async describe(context) {
    return toJson({
      samples,
      question:
        manifest.steps[0]!.type === "decision"
          ? manifest.steps[0]!.question
          : null,
      binding,
      liveEnabled: liveEnabled(context.environment.sandbox.isolated),
    });
  },
  async run(context, request, emit, signal) {
    const ticket = request.options.ticket;
    if (typeof ticket !== "string" || !ticket.trim() || ticket.length > 4000)
      throw new Error("Enter a ticket of 1–4000 characters.");
    if (
      request.mode === "live" &&
      !liveEnabled(context.environment.sandbox.isolated)
    )
      throw new Error(
        "Live decisions require an isolated showcase and a configured decision provider key.",
      );
    const runId = randomUUID();
    const runtime = createAgentRuntime({
      manifest,
      config,
      ...(request.mode === "scripted" ? { decisions: scripted } : {}),
      subRuns: {
        async execute(request) {
          return {
            runId: randomUUID(),
            output: { queue: request.manifestReference ?? "review" },
          };
        },
      },
      eventSinks: [{ emit: (event) => emit({ kind: "event", event }) }],
    });
    emit({
      kind: "accepted",
      runId,
      mode: request.mode,
      sandbox: context.environment.sandbox.kind,
    });
    const result = await runtime.run({
      manifest,
      runId,
      variables: [{ key: "ticket", value: ticket }],
      signal,
    });
    emit({ kind: "result", result: summarizeResult(result) });
  },
};
