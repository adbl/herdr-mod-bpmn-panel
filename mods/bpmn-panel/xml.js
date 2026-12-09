// A small XML reader for BPMN files. No DOM exists in mods, so this keeps
// what the viewer needs: elements, attributes, text, and the source offsets
// of attribute values (so an edit can later be spliced into the original text).

const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function decodeEntities(s) {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

/** The name without its namespace prefix: `bpmn:task` → `task`. */
export function localName(name) {
  const i = name.indexOf(":");
  return i < 0 ? name : name.slice(i + 1);
}

/**
 * Parses `src` into a tree of `{ name, local, attrs, spans, children, text, start, end }`.
 * `spans[attr]` is `[start, end)` of the raw attribute value in `src`.
 */
export function parseXml(src) {
  const root = { name: "#document", local: "#document", attrs: {}, spans: {}, children: [], text: "", start: 0, end: src.length };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const n = src.length;
  let i = 0;

  const fail = (msg, at) => {
    const line = src.slice(0, at).split("\n").length;
    throw new Error(`XML: ${msg} (line ${line})`);
  };

  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      top().text += decodeEntities(src.slice(i));
      break;
    }
    if (lt > i) top().text += decodeEntities(src.slice(i, lt));

    if (src.startsWith("<!--", lt)) {
      const e = src.indexOf("-->", lt + 4);
      if (e < 0) fail("unclosed comment", lt);
      i = e + 3;
      continue;
    }
    if (src.startsWith("<![CDATA[", lt)) {
      const e = src.indexOf("]]>", lt + 9);
      if (e < 0) fail("unclosed CDATA", lt);
      top().text += src.slice(lt + 9, e);
      i = e + 3;
      continue;
    }
    if (src[lt + 1] === "?" || src[lt + 1] === "!") {
      const e = src.indexOf(">", lt);
      if (e < 0) fail("unclosed declaration", lt);
      i = e + 1;
      continue;
    }
    if (src[lt + 1] === "/") {
      const e = src.indexOf(">", lt);
      if (e < 0) fail("unclosed end tag", lt);
      const name = src.slice(lt + 2, e).trim();
      const open = stack.pop();
      if (!open || open === root || open.name !== name) fail(`unexpected </${name}>`, lt);
      open.end = e + 1;
      i = e + 1;
      continue;
    }

    // Start tag.
    let j = lt + 1;
    while (j < n && !/[\s/>]/.test(src[j])) j++;
    const name = src.slice(lt + 1, j);
    if (!name) fail("empty tag name", lt);
    const el = { name, local: localName(name), attrs: {}, spans: {}, children: [], text: "", start: lt, end: -1 };
    top().children.push(el);

    for (;;) {
      while (j < n && /\s/.test(src[j])) j++;
      if (j >= n) fail(`unclosed <${name}>`, lt);
      if (src[j] === ">") { j++; stack.push(el); break; }
      if (src[j] === "/" && src[j + 1] === ">") { j += 2; el.end = j; break; }
      const an = j;
      while (j < n && !/[\s=/>]/.test(src[j])) j++;
      const attr = src.slice(an, j);
      while (j < n && /\s/.test(src[j])) j++;
      if (src[j] !== "=") fail(`attribute ${attr} without value`, j);
      j++;
      while (j < n && /\s/.test(src[j])) j++;
      const q = src[j];
      if (q !== '"' && q !== "'") fail(`unquoted attribute ${attr}`, j);
      const ve = src.indexOf(q, j + 1);
      if (ve < 0) fail(`unclosed attribute ${attr}`, j);
      el.spans[attr] = [j + 1, ve];
      el.attrs[attr] = decodeEntities(src.slice(j + 1, ve));
      j = ve + 1;
    }
    i = j;
  }
  if (stack.length > 1) fail(`unclosed <${top().name}>`, top().start);
  return root;
}

/** Depth-first walk over every element below `node`. */
export function* walk(node) {
  for (const c of node.children) {
    yield c;
    yield* walk(c);
  }
}

export function child(node, local) {
  return node.children.find((c) => c.local === local) ?? null;
}

export function children(node, local) {
  return node.children.filter((c) => c.local === local);
}
