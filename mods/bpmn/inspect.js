// What the inspector shows for one element, worked out from the document.

import { child, children, walk } from "./xml.js";

/** `userTask` → `User task`. */
export function typeLabel(type) {
  const words = type.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Attributes worth a line of their own; the rest are under All attributes.
const NAMED = {
  calledElement: "Called process",
  "camunda:calledElementBinding": "Binding",
  "camunda:calledElementVersion": "Version",
  "camunda:type": "Implementation",
  "camunda:topic": "Topic",
  "camunda:class": "Java class",
  "camunda:expression": "Expression",
  "camunda:delegateExpression": "Delegate",
  "camunda:decisionRef": "Decision",
  "camunda:assignee": "Assignee",
  "camunda:candidateUsers": "Candidate users",
  "camunda:candidateGroups": "Candidate groups",
  "camunda:formKey": "Form",
  "camunda:dueDate": "Due date",
  "camunda:errorMessage": "Error message",
  "camunda:escalationCodeVariable": "Escalation code variable",
  "camunda:errorCodeVariable": "Error code variable",
  "camunda:asyncBefore": "Async before",
  "camunda:asyncAfter": "Async after",
  scriptFormat: "Script format",
};
// Attributes that point at another element in the diagram.
const LINKS = { attachedToRef: "Attached to", default: "Default flow", sourceRef: "From", targetRef: "To" };

const text = (node) => (node?.text ?? "").trim();

export function displayName(model, id) {
  const el = model.byId.get(id);
  if (!el) return id;
  return el.attrs.name?.trim() || typeLabel(el.local);
}

/**
 * `{ id, type, name, fields, documentation, incoming, outgoing, attrs, extensions }`.
 * A field is `{ label, value, ref? }`; `ref` is an id the inspector can select.
 */
export function describe(model, id) {
  const el = model.byId.get(id);
  if (!el) return null;
  const fields = [];
  const add = (label, value, ref) => {
    if (value !== undefined && value !== null && value !== "") fields.push(ref ? { label, value, ref } : { label, value });
  };
  const nameOf = (rid) => displayName(model, rid);

  for (const [attr, label] of Object.entries(LINKS)) {
    const rid = el.attrs[attr];
    if (rid) add(label, nameOf(rid), model.byId.has(rid) ? rid : undefined);
  }
  if (el.local === "boundaryEvent") add("Interrupting", el.attrs.cancelActivity === "false" ? "No" : "Yes");
  for (const [attr, label] of Object.entries(NAMED)) add(label, el.attrs[attr]);

  // Event definitions, with what they refer to resolved.
  for (const def of el.children.filter((c) => c.local.endsWith("EventDefinition"))) {
    const kind = def.local.slice(0, -"EventDefinition".length);
    add("Event", typeLabel(kind));
    const refAttr = Object.keys(def.attrs).find((k) => k.endsWith("Ref"));
    const ref = refAttr && model.byId.get(def.attrs[refAttr]);
    if (ref) {
      add(typeLabel(ref.local), ref.attrs.name);
      add("Code", ref.attrs.errorCode ?? ref.attrs.escalationCode);
      add("Error message", ref.attrs["camunda:errorMessage"]);
    }
    // Camunda puts external-task settings of message events on the definition.
    for (const [attr, label] of Object.entries(NAMED)) add(label, def.attrs[attr]);
    for (const t of ["timeDuration", "timeDate", "timeCycle"]) add(typeLabel(t), text(child(def, t)));
    add("Condition", text(child(def, "condition")));
  }

  const mi = child(el, "multiInstanceLoopCharacteristics");
  if (mi) {
    add("Multi-instance", mi.attrs.isSequential === "true" ? "Sequential" : "Parallel");
    add("Collection", mi.attrs["camunda:collection"]);
    add("Element variable", mi.attrs["camunda:elementVariable"]);
    add("Cardinality", text(child(mi, "loopCardinality")));
    add("Completion", text(child(mi, "completionCondition")));
  }
  if (child(el, "standardLoopCharacteristics")) add("Loop", "Yes");
  add("Condition", text(child(el, "conditionExpression")));
  add("Script", text(child(el, "script")));

  // A data association's other end is the element it sits in.
  const edge = model.edges.find((e) => e.id === id);
  if (edge && !el.attrs.sourceRef && edge.source) add("From", nameOf(edge.source), edge.source);
  if (edge && !el.attrs.targetRef && edge.target) add("To", nameOf(edge.target), edge.target);

  const flow = (e, end) => ({ id: e.id, label: e.name || `${end === "source" ? "from" : "to"} ${nameOf(e[end])}` });
  const extensions = [];
  const ext = child(el, "extensionElements");
  if (ext) {
    for (const node of walk(ext)) {
      const label = node.attrs.name ?? node.attrs.id;
      if (!label) continue;
      const value = node.attrs.value ?? (node.children.length ? "" : text(node));
      extensions.push({ kind: typeLabel(node.local), label, value });
    }
  }

  return {
    id,
    type: typeLabel(el.local),
    name: el.attrs.name?.trim() || "",
    fields,
    documentation: children(el, "documentation").map(text).filter(Boolean).join("\n\n"),
    incoming: edge ? [] : model.edges.filter((e) => e.target === id).map((e) => flow(e, "source")),
    outgoing: edge ? [] : model.edges.filter((e) => e.source === id).map((e) => flow(e, "target")),
    attrs: Object.entries(el.attrs),
    extensions,
  };
}
