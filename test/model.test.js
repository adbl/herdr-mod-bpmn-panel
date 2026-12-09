import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseXml, walk } from "../mods/bpmn-panel/xml.js";
import { buildModel } from "../mods/bpmn-panel/model.js";

const fixture = readFileSync(new URL("./fixtures/order.bpmn", import.meta.url), "utf8");

test("attribute spans point at the raw values in the source", () => {
  const doc = parseXml(fixture);
  for (const el of walk(doc)) {
    for (const [k, [s, e]] of Object.entries(el.spans)) {
      const raw = fixture.slice(s, e);
      assert.ok(!raw.includes('"'), `${el.name} ${k}`);
      if (!raw.includes("&")) assert.equal(raw, el.attrs[k]);
    }
  }
});

test("entities are decoded", () => {
  const m = buildModel(parseXml(fixture));
  assert.equal(m.shapes.find((s) => s.id === "review").name, "Review order & address");
});

test("shapes, edges and their details", () => {
  const m = buildModel(parseXml(fixture));
  const s = Object.fromEntries(m.shapes.map((x) => [x.id, x]));
  assert.equal(m.shapes.length, 13);
  assert.equal(m.edges.length, 8);
  assert.equal(s.start.event, "message");
  assert.deepEqual(s.start.label, { x: 157, y: 185, w: 86, h: 27 });
  assert.equal(s["review-timeout"].interrupting, false);
  assert.equal(s["review-timeout"].event, "timer");
  assert.equal(s["in-stock"].markerVisible, true);
  assert.equal(s["pick-items"].loop, "sequential");
  assert.equal(s["out-of-stock"].event, "escalation");
  assert.equal(s.note.text, "Weekdays only\nbefore 15:00");
  assert.equal(s.store.kind, "datastore");
  const e = Object.fromEntries(m.edges.map((x) => [x.id, x]));
  assert.equal(e.f3.isDefault, true);
  assert.equal(e.a1.directed, false);
  assert.equal(e.doa1.type, "dataOutputAssociation");
});

test("containers draw first, boundary events last", () => {
  const m = buildModel(parseXml(fixture));
  assert.deepEqual(m.shapes.slice(0, 3).map((s) => s.kind), ["pool", "lane", "lane"]);
  assert.equal(m.shapes.at(-1).type, "boundaryEvent");
});

test("extent covers shapes and labels", () => {
  const m = buildModel(parseXml(fixture));
  assert.deepEqual(m.bounds, { x: 100, y: 60, w: 900, h: 426 });
});

test("bad XML says where", () => {
  assert.throws(() => parseXml("<a>\n<b></a>"), /line 2/);
});

// BPMN_SAMPLES=<dir> runs every .bpmn below it through the parser.
const samples = process.env.BPMN_SAMPLES;
test("sample files parse", { skip: !samples && "set BPMN_SAMPLES to a folder of .bpmn files" }, () => {
  const files = [];
  const scan = (dir) => {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, d.name);
      if (d.isDirectory() && d.name !== "node_modules" && !d.name.startsWith(".")) scan(p);
      else if (d.isFile() && d.name.endsWith(".bpmn")) files.push(p);
    }
  };
  scan(samples);
  assert.ok(files.length > 0);
  for (const f of files) {
    const m = buildModel(parseXml(readFileSync(f, "utf8")));
    assert.ok(!m.error, `${f}: ${m.error}`);
    assert.ok(m.shapes.length > 0 && m.bounds, f);
  }
});
