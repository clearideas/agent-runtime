import assert from "node:assert/strict";
import test from "node:test";

import {
  applySandboxChoice,
  assertModeAllowed,
  type ShowcaseEnvironment,
} from "../lib/environment.ts";
import { parseAgentRuntimeConfig } from "@clearideas/agent-runtime";
import { hostSource, runDemo, startShowcase } from "./helpers.ts";

test("serves the gallery, demo pages, and vendor assets under a strict CSP", async (context) => {
  const { baseURL } = await startShowcase(context);
  for (const page of [
    "/",
    "/demos/repo-mechanic",
    "/assets/showcase.css",
    "/vendor/marked.js",
  ]) {
    const response = await fetch(`${baseURL}${page}`);
    assert.equal(response.status, 200, page);
    assert.match(
      response.headers.get("content-security-policy") ?? "",
      /default-src 'self'; script-src 'self'/u,
    );
  }
  const html = await (await fetch(`${baseURL}/demos/repo-mechanic`)).text();
  assert.doesNotMatch(
    html,
    /<(?:script|img|link|iframe|source)\b[^>]*(?:src|href)=["']https?:\/\//u,
    "no external resources",
  );
  assert.equal((await fetch(`${baseURL}/assets/../server.ts`)).status, 404);
});

test("lists all nine demos and describes the ready ones", async (context) => {
  const { baseURL } = await startShowcase(context);
  const catalog = await (await fetch(`${baseURL}/api/demos`)).json();
  assert.deepEqual(
    catalog.map((entry: { id: string }) => entry.id),
    [
      "repo-mechanic",
      "durable-runs",
      "guardrails",
      "document-library",
      "orchestration",
      "decisions",
      "long-investigation",
      "data-chat",
      "document-chat",
    ],
  );
  const demo = await (await fetch(`${baseURL}/api/demos/repo-mechanic`)).json();
  assert.equal(demo.manifest.id, "repo-mechanic");
  assert.equal(demo.workspace.name, "invoice-service");
  assert.deepEqual(demo.sandbox.commands, ["run_tests"]);
  // Data Chat describes itself even when the installed runtime cannot run it.
  const chat = await (await fetch(`${baseURL}/api/demos/data-chat`)).json();
  assert.equal(chat.suggestions.length, 5);
  assert.deepEqual(
    chat.manifest.steps.map((step: { id: string }) => step.id),
    ["moderate", "analyze", "chart", "reply"],
  );
  assert.equal(chat.limits.maxMessages, 6);
  const documents = await (
    await fetch(`${baseURL}/api/demos/document-chat`)
  ).json();
  assert.deepEqual(
    documents.manifest.steps.map((step: { id: string }) => step.id),
    ["read", "revise", "save"],
  );
  assert.equal(documents.sample.url, "/api/demos/document-chat/sample");
  const sample = await fetch(`${baseURL}${documents.sample.url}`);
  assert.equal(sample.status, 200);
  assert.equal(
    Buffer.from(await sample.arrayBuffer())
      .subarray(0, 2)
      .toString(),
    "PK",
  );
});

test("serves only declared source files", async (context) => {
  const { baseURL } = await startShowcase(context);
  const host = await fetch(
    `${baseURL}/api/demos/repo-mechanic/source?path=${hostSource("repo-mechanic")}`,
  );
  assert.equal(host.status, 200);
  assert.match((await host.json()).text, /composeRuntime|compose_runtime/u);
  const denied = await fetch(
    `${baseURL}/api/demos/repo-mechanic/source?path=server.ts`,
  );
  assert.equal(denied.status, 404);
});

test("live mode is refused without an isolated sandbox and a provider key", async (context) => {
  const { baseURL } = await startShowcase(context, { sandbox: "unisolated" });
  const messages = await runDemo(baseURL, "repo-mechanic", { mode: "live" });
  const error = messages.find((message) => message.kind === "error");
  // Without python3 (Windows without Python, say) the unisolated fallback
  // is unavailable too, and the run is refused for having no sandbox.
  assert.match(
    error?.error.message ?? "",
    /isolated sandbox|No sandbox is available/u,
  );
});

const environment = (
  kind: ShowcaseEnvironment["sandbox"]["kind"],
  live = true,
): ShowcaseEnvironment => ({
  sandbox: {
    kind,
    isolated: kind === "bubblewrap" || kind === "docker",
    detail: "",
    notes: [],
  },
  python: "Python 3",
  live: {
    available: live,
    reason: live ? "openai/gpt-6-luna" : "Set OPENAI_API_KEY",
    provider: "openai",
    model: "gpt-6-luna",
  },
  loopback: true,
});

test("mode policy and sandbox substitution", () => {
  assert.throws(
    () => assertModeAllowed(environment("none"), "scripted"),
    /No sandbox/u,
  );
  assert.throws(
    () => assertModeAllowed(environment("bubblewrap", false), "live"),
    /OPENAI_API_KEY/u,
  );
  assert.doesNotThrow(() =>
    assertModeAllowed(environment("unisolated", false), "scripted"),
  );

  const config = parseAgentRuntimeConfig({
    version: "1.0",
    sandbox: { driver: "bubblewrap", commands: { t: { argv: ["true"] } } },
  });
  const docker = applySandboxChoice(config, {
    kind: "docker",
    isolated: true,
    image: "python:3.12-slim",
    detail: "",
    notes: [],
  });
  assert.equal(docker.config.sandbox?.driver, "docker");
  assert.equal(docker.config.sandbox?.image, "python:3.12-slim");
  assert.deepEqual(Object.keys(docker.config.sandbox?.commands ?? {}), ["t"]);
  const fallback = applySandboxChoice(config, {
    kind: "unisolated",
    isolated: false,
    detail: "",
    notes: [],
  });
  assert.equal(fallback.config.sandbox?.driver, "host");
  assert.ok(fallback.sandboxProvider);
});

test("rejects cross-origin browser mutations while allowing this showcase and local clients", async (context) => {
  const { baseURL } = await startShowcase(context);
  for (const origin of ["https://untrusted.example", "null"]) {
    const response = await fetch(`${baseURL}/api/demos/repo-mechanic/reset`, {
      method: "POST",
      headers: { origin, "content-type": "text/plain" },
      body: "{}",
    });
    assert.equal(response.status, 403, origin);
  }
  for (const origin of [undefined, baseURL]) {
    const response = await fetch(`${baseURL}/api/demos/repo-mechanic/reset`, {
      method: "POST",
      headers: {
        ...(origin ? { origin } : {}),
        "content-type": "application/json",
      },
      body: "{}",
    });
    assert.equal(response.status, 200);
  }
});
