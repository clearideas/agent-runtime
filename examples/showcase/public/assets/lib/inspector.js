import { h, formatDuration } from "./ui.js";

const tokenFields = [
  "inputTokens",
  "outputTokens",
  "cachedInputTokens",
  "cacheWriteTokens",
  "reasoningTokens",
  "totalTokens",
];
const labels = [
  "Input",
  "Output",
  "Cache reads",
  "Cache writes",
  "Reasoning",
  "Total",
];
const number = (value) => (value == null ? "—" : value.toLocaleString("en-US"));
const duration = (value) => (value == null ? null : formatDuration(value));
const join = (...parts) =>
  parts.filter((p) => p != null && p !== "").join(" · ");
const reasons = {
  tool_not_authorized: "Host policy denied this tool",
  tool_not_allowed: "This step cannot use that tool",
  invalid_tool_input: "The arguments did not match the tool schema",
  "retryable-error": "Temporary provider error",
  "context-overflow": "Input exceeded the context window",
  "invalid-output": "Response failed validation",
  "truncated-output": "Incomplete response",
  "empty-output": "Empty response",
};
const detail = (code) => (Object.hasOwn(reasons, code) ? reasons[code] : code);
const diagnostic = (type) =>
  [
    "model.warning",
    "model.retry",
    "context.reduced",
    "diagnostic",
    "run.suspended",
    "run.interrupted",
    "run.failed",
    "step.failed",
    "run.cancelled",
  ].includes(type);

// Only project fields needed for display. Do not retain provider payloads or deltas.
export function executionView() {
  const rows = [],
    tokens = {},
    currencies = new Set();
  let requests = 0,
    tools = 0,
    retries = 0,
    reductions = 0,
    priced = 0,
    cost = 0,
    measurements = 0,
    summaryTokens = 0,
    estimated = false;
  const seen = new Set();
  return {
    rows,
    tokens,
    get stats() {
      return { requests, tools, retries, reductions, summaryTokens, estimated };
    },
    costLabel(mode) {
      if (mode === "scripted") return "Scripted · no spend";
      if (!priced || currencies.size !== 1) return "Cost unknown";
      return join(
        priced < Math.max(requests, measurements)
          ? "Partial estimate"
          : "Estimated cost",
        [...currencies][0] + " " + Number(cost.toPrecision(6)),
      );
    },
    add(event) {
      const {
        type,
        data: d = {},
        stepPath,
        stepId,
        attempt = 1,
        sequence,
      } = event;
      if (
        type.endsWith(".delta") ||
        ["run.heartbeat", "checkpoint.saved", "model.tool.requested"].includes(
          type,
        )
      )
        return false;
      const key = [event.runId, attempt, sequence].join("/");
      if (sequence != null && seen.has(key)) return false;
      if (sequence != null) seen.add(key);
      let note,
        alert = diagnostic(type);
      switch (type) {
        case "model.started":
          requests++;
          note = join(d.model, d.purpose);
          break;
        case "model.completed":
          note = join(d.model, d.purpose, d.finishReason);
          break;
        case "model.usage": {
          const u = d.usage ?? {};
          measurements++;
          estimated ||= u.metadata?.estimated === true;
          const total =
            u.totalTokens ??
            (u.inputTokens != null && u.outputTokens != null
              ? u.inputTokens + u.outputTokens
              : undefined);
          for (const field of tokenFields) {
            const value = field === "totalTokens" ? total : u[field];
            if (Number.isFinite(value))
              tokens[field] = (tokens[field] ?? 0) + value;
          }
          if (d.purpose === "summarize" && total != null)
            summaryTokens += total;
          if (Number.isFinite(u.estimatedCost)) {
            priced++;
            cost += u.estimatedCost;
            currencies.add(
              /^[A-Z]{3}$/u.test(u.metadata?.currency)
                ? u.metadata.currency
                : "",
            );
          }
          note = join(d.purpose, number(total) + " tokens");
          break;
        }
        case "model.retry":
          retries++;
          note = join(
            detail(d.reason),
            d.attempt ? "After try " + d.attempt : null,
            d.delayMs != null ? "Wait " + duration(d.delayMs) : null,
          );
          break;
        case "model.warning":
        case "diagnostic":
          note = join(d.code, d.feature);
          break;
        case "model.tool.started":
          note = d.toolName;
          break;
        case "model.tool.completed":
          tools++;
          alert = !!(d.failed || d.rejected);
          note = join(
            d.toolName,
            d.outcome ??
              (d.rejected ? "rejected" : d.failed ? "failed" : "success"),
            detail(d.errorCode),
          );
          break;
        case "context.reduced":
          reductions++;
          note = join(
            d.scope,
            d.strategy,
            d.reason,
            number(d.bytesBefore) + " → " + number(d.bytesAfter) + " bytes",
          );
          break;
        case "sandbox.command.completed":
          alert = d.timedOut || d.exitCode !== 0;
          note = join(
            d.name,
            d.timedOut ? "Timed out" : "Exit " + d.exitCode,
            d.filesChanged?.length
              ? d.filesChanged.length + " files changed"
              : null,
          );
          break;
        default:
          note = join(d.kind, detail(d.reason), d.errorCode);
      }
      rows.push({
        key: attempt + "." + sequence,
        type,
        step: stepPath ?? stepId,
        note,
        elapsed: duration(d.latencyMs ?? d.durationMs),
        alert,
        request: d.requestId,
      });
      return true;
    },
  };
}

export function createInspector(anchor, demoId) {
  const chat = ["document-chat", "data-chat"].includes(demoId);
  let view = executionView(),
    mode,
    active = "Overview",
    prior = 0,
    turns = 0,
    frame;
  const panel = h("section.card.execution-inspector", {
    hidden: true,
    "aria-label": "Execution inspector",
  });
  const heading = h("h2", { text: "Execution inspector" });
  const nav = h("div.execution-nav", { "aria-label": "Execution views" });
  const content = h("div.execution-content");
  panel.append(h("div.execution-header", {}, heading, nav), content);
  anchor.before(panel);
  const metrics = (pairs) =>
    h(
      "dl.execution-metrics",
      {},
      pairs.map(([title, value]) =>
        h("div", {}, h("dt", { text: title }), h("dd", { text: value })),
      ),
    );
  const text = (value) => h("p.caption", { text: value });
  const list = (rows) =>
    h(
      "ol.execution-rows",
      {},
      rows.map((row) =>
        h(
          "li",
          {},
          h("span.mono", { text: row.key }),
          h("strong", { text: row.type, title: row.request }),
          h("span", { text: join(row.step, row.note) }),
          h("span.mono", { text: row.elapsed }),
        ),
      ),
    );
  function draw() {
    frame = undefined;
    panel.hidden = !view.rows.length;
    const s = view.stats,
      t = view.tokens,
      issues = view.rows.filter((r) => r.alert);
    for (const button of nav.children)
      button.setAttribute(
        "aria-pressed",
        String(button.textContent === active),
      );
    content.replaceChildren();
    if (active === "Overview") {
      content.append(
        metrics([
          ["Requests", s.requests],
          ["Tool calls", s.tools],
          ["Retries", s.retries],
          ["Reductions", s.reductions],
          ["Tokens", number(t.totalTokens)],
        ]),
      );
      const last = view.rows.at(-1);
      content.append(
        text(
          join(
            chat ? "Turn " + (turns + 1) : null,
            last?.type,
            last?.step,
            last?.note,
            view.costLabel(mode),
          ),
        ),
      );
      if (issues.length)
        content.append(
          text(
            join("Latest diagnostic", issues.at(-1).type, issues.at(-1).note),
          ),
        );
    } else if (active === "Usage") {
      content.append(
        metrics(labels.map((label, i) => [label, number(t[tokenFields[i]])])),
        text(
          join(
            mode === "scripted"
              ? "Scripted token estimates"
              : s.estimated
                ? "Estimated tokens"
                : "Reported tokens",
            view.costLabel(mode),
          ),
        ),
      );
      if (s.summaryTokens)
        content.append(
          text(
            number(s.summaryTokens) +
              " tokens used for summarization, included above.",
          ),
        );
      if (chat)
        content.append(
          text(
            number(prior + (t.totalTokens ?? 0)) +
              " recorded tokens across turns on this page.",
          ),
        );
      content.append(
        text(
          "Cache counts are part of input. Reasoning is part of output. A dash means usage was unavailable.",
        ),
      );
    } else if (active === "Diagnostics" && !issues.length)
      content.append(
        text("No warnings, retries, reductions or failures recorded."),
      );
    else content.append(list(active === "Diagnostics" ? issues : view.rows));
  }
  for (const label of ["Overview", "Trajectory", "Usage", "Diagnostics"])
    nav.append(
      h("button", {
        type: "button",
        text: label,
        onclick: () => {
          active = label;
          draw();
        },
      }),
    );
  return {
    reset(resume = false, clear = false) {
      if (resume) return;
      if (clear) {
        prior = 0;
        turns = 0;
      } else if (chat && view.rows.length) {
        prior += view.tokens.totalTokens ?? 0;
        turns++;
      }
      view = executionView();
      mode = undefined;
      panel.hidden = true;
    },
    receive(message) {
      if (message.kind === "accepted") mode = message.mode;
      if (
        message.kind === "event" &&
        view.add(message.event) &&
        frame === undefined
      )
        frame = requestAnimationFrame(draw);
    },
  };
}
