// BPMN document → what the viewer draws. BPMN files carry their own layout
// (BPMNDiagram: bounds per shape, waypoints per edge), so this only reads it.

import { walk, child, children } from "./xml.js";

const TASKS = new Set([
  "task", "userTask", "serviceTask", "sendTask", "receiveTask", "manualTask",
  "businessRuleTask", "scriptTask", "callActivity",
]);
const EVENTS = new Set([
  "startEvent", "endEvent", "intermediateCatchEvent", "intermediateThrowEvent", "boundaryEvent",
]);
const GATEWAYS = new Set([
  "exclusiveGateway", "parallelGateway", "inclusiveGateway", "eventBasedGateway", "complexGateway",
]);
const SUBPROCESSES = new Set(["subProcess", "transaction", "adHocSubProcess"]);

/** What a shape is drawn as. */
export function kindOf(type) {
  if (TASKS.has(type)) return "task";
  if (EVENTS.has(type)) return "event";
  if (GATEWAYS.has(type)) return "gateway";
  if (SUBPROCESSES.has(type)) return "subprocess";
  if (type === "participant") return "pool";
  if (type === "lane") return "lane";
  if (type === "textAnnotation") return "annotation";
  if (type === "dataStoreReference") return "datastore";
  if (type === "dataObjectReference" || type === "dataInput" || type === "dataOutput") return "dataobject";
  if (type === "group") return "group";
  return "other";
}

// Lower layers draw first.
const LAYER = { pool: 0, lane: 1, group: 2, subprocess: 3 };

function bounds(node) {
  const b = node && child(node, "Bounds");
  if (!b) return null;
  const n = (k) => Number(b.attrs[k]) || 0;
  return { x: n("x"), y: n("y"), w: n("width"), h: n("height") };
}

function eventDefinition(el) {
  const def = el.children.find((c) => c.local.endsWith("EventDefinition"));
  return def ? def.local.slice(0, -"EventDefinition".length) : null;
}

function loopOf(el) {
  const mi = child(el, "multiInstanceLoopCharacteristics");
  if (mi) return mi.attrs.isSequential === "true" ? "sequential" : "parallel";
  if (child(el, "standardLoopCharacteristics")) return "loop";
  return null;
}

/** Builds `{ shapes, edges, bounds, error? }` from a parsed document. */
export function buildModel(doc) {
  const byId = new Map();
  const parentOf = new Map();
  const index = (node) => {
    for (const c of node.children) {
      parentOf.set(c, node);
      if (c.attrs.id) byId.set(c.attrs.id, c);
      index(c);
    }
  };
  index(doc);

  // Defaults are declared on the gateway; the flow itself doesn't say.
  const defaults = new Set();
  for (const el of byId.values()) if (el.attrs.default) defaults.add(el.attrs.default);

  // The first diagram is the main one; later ones are drill-downs of collapsed subprocesses.
  const diagram = [...walk(doc)].find((el) => el.local === "BPMNDiagram");
  const plane = diagram && child(diagram, "BPMNPlane");
  if (!plane) return { shapes: [], edges: [], bounds: null, error: "No diagram layout in this file" };

  const shapes = [];
  const edges = [];
  for (const di of plane.children) {
    const el = byId.get(di.attrs.bpmnElement);
    if (!el) continue;
    const type = el.local;
    const name = el.attrs.name?.trim() || "";
    const labelNode = child(di, "BPMNLabel");
    const label = bounds(labelNode);

    if (di.local === "BPMNShape") {
      const b = bounds(di);
      if (!b) continue;
      const kind = kindOf(type);
      shapes.push({
        id: el.attrs.id,
        type,
        kind,
        name,
        ...b,
        label,
        text: kind === "annotation" ? (child(el, "text")?.text ?? "").trim() : "",
        expanded: di.attrs.isExpanded === "true",
        horizontal: di.attrs.isHorizontal !== "false",
        markerVisible: di.attrs.isMarkerVisible === "true",
        event: kind === "event" ? eventDefinition(el) : null,
        interrupting: el.attrs.cancelActivity !== "false" && el.attrs.isInterrupting !== "false",
        loop: loopOf(el),
        attachedTo: el.attrs.attachedToRef ?? null,
      });
    } else if (di.local === "BPMNEdge") {
      const { source, target } = endpoints(el, parentOf);
      const points = children(di, "waypoint").map((p) => ({ x: Number(p.attrs.x) || 0, y: Number(p.attrs.y) || 0 }));
      if (points.length < 2) continue;
      edges.push({
        id: el.attrs.id,
        type,
        name,
        points,
        label,
        source,
        target,
        isDefault: defaults.has(el.attrs.id),
        directed: type !== "association" || (el.attrs.associationDirection ?? "None") !== "None",
      });
    }
  }

  // Stable sort: containers below, and bigger subprocesses below the ones nested in them.
  const layer = (s) => (s.kind === "subprocess" && !s.expanded ? 4 : LAYER[s.kind] ?? (s.type === "boundaryEvent" ? 5 : 4));
  shapes.sort((a, b) => layer(a) - layer(b) || (layer(a) === 3 ? b.w * b.h - a.w * a.h : 0));

  return { shapes, edges, bounds: extent(shapes, edges), byId };
}

// Data associations name only one end; the other is the element they sit in.
function endpoints(el, parentOf) {
  const ref = (k) => el.attrs[k] ?? child(el, k)?.text.trim() ?? null;
  if (el.local === "dataOutputAssociation") return { source: parentOf.get(el)?.attrs.id ?? null, target: ref("targetRef") };
  if (el.local === "dataInputAssociation") {
    const src = children(el, "sourceRef")[0]?.text.trim() ?? null;
    return { source: src, target: parentOf.get(el)?.attrs.id ?? null };
  }
  return { source: ref("sourceRef"), target: ref("targetRef") };
}

function extent(shapes, edges) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const s of shapes) {
    add(s.x, s.y);
    add(s.x + s.w, s.y + s.h);
    if (s.label) { add(s.label.x, s.label.y); add(s.label.x + s.label.w, s.label.y + s.label.h); }
  }
  for (const e of edges) for (const p of e.points) add(p.x, p.y);
  if (minX === Infinity) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
