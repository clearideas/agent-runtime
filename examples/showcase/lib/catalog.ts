/** The showcase gallery, in the order the demos are best explored. */
import { decisions } from "../demos/decisions/host.ts";
import { dataChat } from "../demos/data-chat/host.ts";
import { documentChat } from "../demos/document-chat/host.ts";
import { documentLibrary } from "../demos/document-library/host.ts";
import { durableRuns } from "../demos/durable-runs/host.ts";
import { guardrails } from "../demos/guardrails/host.ts";
import { longInvestigation } from "../demos/long-investigation/host.ts";
import { orchestration } from "../demos/orchestration/host.ts";
import { repoMechanic } from "../demos/repo-mechanic/host.ts";
import type { ShowcaseDemo } from "./demo.ts";

export const demos: ShowcaseDemo[] = [
  repoMechanic,
  durableRuns,
  guardrails,
  documentLibrary,
  orchestration,
  decisions,
  longInvestigation,
  dataChat,
  documentChat,
];

export interface CatalogEntry {
  id: string;
  title: string;
  summary: string;
  tagline: string;
  features: string[];
  status: "ready" | "unavailable";
  /** Why the demo cannot run with the installed runtime. */
  unavailable?: string;
}

export const catalog = (): CatalogEntry[] =>
  demos.map((demo) => ({
    id: demo.id,
    title: demo.title,
    summary: demo.summary,
    tagline: demo.tagline,
    features: demo.features,
    status: demo.unavailable ? "unavailable" : "ready",
    ...(demo.unavailable ? { unavailable: demo.unavailable } : {}),
  }));
