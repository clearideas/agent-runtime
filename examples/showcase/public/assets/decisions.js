import { createInspector } from "./lib/inspector.js";
import { getJson, createSourceViewer } from "./lib/page.js";
import { streamRun } from "./lib/stream.js";
import { $, h } from "./lib/ui.js";

async function initialize() {
  const demo = await getJson("/api/demos/decisions");
  const sample = $("#sample"),
    mode = $("#mode"),
    ticket = $("#ticket"),
    status = $("#status"),
    button = $("#submit");
  for (const [index, row] of demo.samples.entries())
    sample.add(new Option(row.title, String(index)));
  const choose = () => {
    ticket.value = demo.samples[Number(sample.value)].text;
  };
  sample.onchange = choose;
  choose();
  if (demo.liveEnabled)
    mode.add(
      new Option(demo.binding.provider + " / " + demo.binding.model, "live"),
    );
  const describe = () => {
    $("#mode-note").textContent =
      mode.value === "live"
        ? "The ticket and criteria will be sent to " +
          demo.binding.provider +
          "."
        : "Scripted probabilities are fixtures. Edited tickets use a review fixture. Handoffs run locally.";
  };
  mode.onchange = describe;
  describe();
  $("#question").textContent = demo.question.instructions;
  for (const [key, description] of Object.entries(demo.question.criteria))
    $("#criteria").append(
      h("dt", { text: key }),
      h("dd", { text: description }),
    );
  await createSourceViewer("decisions", demo.sources);
  button.disabled = false;
  const inspector = createInspector(
    $("#events").closest("details"),
    "decisions",
  );
  $("#ticket-form").onsubmit = async (event) => {
    event.preventDefault();
    button.disabled = true;
    mode.disabled = true;
    sample.disabled = true;
    ticket.readOnly = true;
    status.textContent = "Running decision…";
    $("#distribution").replaceChildren();
    inspector.reset();
    $("#events").replaceChildren();
    try {
      await streamRun(
        "/api/demos/decisions/runs",
        { mode: mode.value, options: { ticket: ticket.value } },
        (msg) => {
          inspector.receive(msg);
          if (msg.kind === "event")
            $("#events").append(
              h("li", {
                text: [msg.event.type, msg.event.stepId]
                  .filter(Boolean)
                  .join(" · "),
              }),
            );
          if (msg.kind === "error") throw new Error(msg.error.message);
          if (msg.kind !== "result") return;
          const route = msg.result.state.route;
          const handoff = msg.result.stepResults.find(
            (s) => s.stepId !== "classify" && s.status === "completed",
          );
          status.textContent = `Selected ${route.choice}. Executed ${handoff?.stepId ?? "no handoff"}.`;
          for (const [key, p] of Object.entries(route.probabilities)) {
            const meter = document.createElement("meter");
            meter.min = 0;
            meter.max = 1;
            meter.value = p;
            $("#distribution").append(
              h(
                "p",
                {},
                h(
                  "label",
                  {},
                  document.createTextNode(key + " "),
                  meter,
                  document.createTextNode(" " + Math.round(p * 100) + "%"),
                ),
              ),
            );
          }
        },
      );
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
      mode.disabled = false;
      sample.disabled = false;
      ticket.readOnly = false;
    }
  };
}
initialize().catch((error) => {
  $("#status").textContent = error.message;
});
