import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseXml } from "../mods/bpmn-panel/xml.js";
import { buildModel } from "../mods/bpmn-panel/model.js";
import { hitTest } from "../mods/bpmn-panel/hit.js";
import { describe, typeLabel } from "../mods/bpmn-panel/inspect.js";

const model = buildModel(parseXml(readFileSync(new URL("./fixtures/order.bpmn", import.meta.url), "utf8")));
const field = (d, label) => d.fields.find((f) => f.label === label);

test("edges know both ends, including data associations", () => {
  const e = Object.fromEntries(model.edges.map((x) => [x.id, x]));
  assert.deepEqual([e.f1.source, e.f1.target], ["start", "review"]);
  assert.deepEqual([e.doa1.source, e.doa1.target], ["ship", "store"]);
});

test("hit testing prefers flow elements, then arrows, then lanes", () => {
  assert.equal(hitTest(model, 320, 150, 5), "review");
  assert.equal(hitTest(model, 350, 200, 5), "review-timeout");
  assert.equal(hitTest(model, 200, 200, 5), "start");
  assert.equal(hitTest(model, 240, 162, 5), "f1");
  assert.equal(hitTest(model, 450, 136, 5), "in-stock");
  assert.equal(hitTest(model, 700, 230, 5), "Lane_sales");
  assert.equal(hitTest(model, 115, 300, 5), "Pool_shop");
  assert.equal(hitTest(model, 600, 121, 5), "a1");
  assert.equal(hitTest(model, 20, 20, 5), null);
});

test("type labels read as words", () => {
  assert.equal(typeLabel("businessRuleTask"), "Business rule task");
  assert.equal(typeLabel("timeDuration"), "Time duration");
});

test("a task shows its Camunda details, docs, flows and extensions", () => {
  const d = describe(model, "ship");
  assert.equal(d.type, "Service task");
  assert.equal(field(d, "Topic").value, "ship-parcel");
  assert.equal(field(d, "Implementation").value, "external");
  assert.equal(d.documentation, "Books the **cheapest** carrier.");
  assert.deepEqual(d.incoming, [{ id: "f5", label: "from Pick items" }]);
  assert.deepEqual(d.outgoing.map((f) => f.id).sort(), ["doa1", "f6"]);
  assert.deepEqual(d.extensions, [{ kind: "Property", label: "carrier", value: "any" }]);
});

test("events resolve what they refer to", () => {
  const d = describe(model, "out-of-stock");
  assert.equal(field(d, "Event").value, "Escalation");
  assert.equal(field(d, "Escalation").value, "out-of-stock");
  assert.equal(field(d, "Code").value, "out-of-stock");
  const t = describe(model, "review-timeout");
  assert.equal(field(t, "Interrupting").value, "No");
  assert.deepEqual(field(t, "Attached to"), { label: "Attached to", value: "Review order & address", ref: "review" });
});

test("a flow shows its ends and condition", () => {
  const d = describe(model, "f4");
  assert.deepEqual(field(d, "From"), { label: "From", value: "In stock?", ref: "in-stock" });
  assert.equal(field(d, "Condition").value, "${!inStock}");
  assert.equal(field(describe(model, "doa1"), "To").ref, "store");
  assert.equal(field(describe(model, "in-stock"), "Default flow").ref, "f3");
});
