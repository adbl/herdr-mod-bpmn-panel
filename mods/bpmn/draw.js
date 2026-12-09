// Draws a model through a camera: screen = model * s + t.
// Shapes are absolutely placed divs; lines and symbols are native paths.

import { div, PathBuilder } from "gpui-kit";
import { v_flex } from "gpui-base";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A path layer covering the whole diagram; coordinates are its local px. */
const layer = (path, color) => window.paint_path(path, color).absolute().left(0).top(0).size_full();
/** A path in a box; coordinates are local to the box. */
const boxed = (path, color, w, h, x = 0, y = 0) => window.paint_path(path, color).absolute().left(x).top(y).w(w).h(h);

function circle(b, cx, cy, r) {
  return b.move_to(cx + r, cy).arc_to(r, r, 0, false, true, cx - r, cy).arc_to(r, r, 0, false, true, cx + r, cy).close();
}

/** Points given as fractions of a `w` × `h` box. */
const frac = (pts, w, h = w) => pts.map(([x, y]) => [x * w, y * h]);

export function drawDiagram(model, cam, view, t, selection = null) {
  const { s, tx, ty } = cam;
  const X = (x) => x * s + tx;
  const Y = (y) => y * s + ty;
  const fs = 11 * s;
  const ctx = {
    s, fs, t,
    text: fs >= 4.5,
    sw: clamp(1.5 * s, 1, 3),
    line: t.foreground,
    soft: t.muted,
    fill: t.surface,
    bg: t.background,
  };
  const onScreen = (x, y, w, h) => x + w >= 0 && y + h >= 0 && x <= view.width && y <= view.height;

  const below = [];
  const above = [];
  const labels = [];
  for (const sh of model.shapes) {
    const b = { x: X(sh.x), y: Y(sh.y), w: sh.w * s, h: sh.h * s };
    if (onScreen(b.x, b.y, b.w, b.h)) {
      const el = shape(sh, b, ctx);
      if (el) (isContainer(sh) ? below : above).push(el);
    }
    if (ctx.text && sh.name && hasOutsideLabel(sh)) {
      const lb = sh.label
        ? { x: X(sh.label.x), y: Y(sh.label.y), w: sh.label.w * s, h: sh.label.h * s }
        : { x: b.x + b.w / 2 - 50 * s, y: b.y + b.h + 4 * s, w: 100 * s, h: 20 * s };
      if (onScreen(lb.x - 20 * s, lb.y, lb.w + 40 * s, lb.h + 20 * s)) labels.push(label(sh.id, sh.name, lb, ctx));
    }
  }
  for (const e of model.edges) {
    if (ctx.text && e.name && e.label) {
      const lb = { x: X(e.label.x), y: Y(e.label.y), w: e.label.w * s, h: e.label.h * s };
      if (onScreen(lb.x - 20 * s, lb.y, lb.w + 40 * s, lb.h + 20 * s)) labels.push(label(e.id, e.name, lb, ctx));
    }
  }

  const marks = selection ? highlight(model, selection, X, Y, ctx) : [];
  return [...below, ...edges(model.edges, X, Y, ctx, onScreen), ...above, ...marks, ...labels];
}

const isContainer = (sh) => sh.kind === "pool" || sh.kind === "lane" || sh.kind === "group" || (sh.kind === "subprocess" && sh.expanded);
const hasOutsideLabel = (sh) => sh.kind === "event" || sh.kind === "gateway" || sh.kind === "datastore" || sh.kind === "dataobject";

function label(id, text, b, ctx) {
  // Fonts differ from the modeler's, so give the text a little room either side.
  const pad = 12 * ctx.s;
  return div().id(`label-${id}`).absolute().left(b.x - pad).top(b.y).w(b.w + 2 * pad)
    .text_size(ctx.fs).line_height(1.15).text_center().whitespace_normal().text_color(ctx.line)
    .child(text);
}

function shape(sh, b, ctx) {
  switch (sh.kind) {
    case "pool":
    case "lane": return container(sh, b, ctx);
    case "subprocess": return sh.expanded ? expandedSub(sh, b, ctx) : task(sh, b, ctx);
    case "task": return task(sh, b, ctx);
    case "event": return event(sh, b, ctx);
    case "gateway": return gateway(sh, b, ctx);
    case "annotation": return annotation(sh, b, ctx);
    case "datastore": return datastore(sh, b, ctx);
    case "dataobject": return dataobject(sh, b, ctx);
    case "group": return div().id(`s-${sh.id}`).absolute().left(b.x).top(b.y).w(b.w).h(b.h).rounded(8 * ctx.s).border(1).border_dashed().border_color(ctx.soft);
    default: return div().id(`s-${sh.id}`).absolute().left(b.x).top(b.y).w(b.w).h(b.h).border(1).border_dashed().border_color(ctx.soft);
  }
}

// Pools and lanes: a frame with the name in a strip along the start edge.
// GPUI can't rotate text, so a horizontal pool's name runs down in stacked letters.
function container(sh, b, ctx) {
  const strip = 30 * ctx.s;
  const el = div().id(`s-${sh.id}`).absolute().left(b.x).top(b.y).w(b.w).h(b.h).border(1).border_color(ctx.soft);
  if (!ctx.text || !sh.name) return el;
  if (!sh.horizontal) {
    return el.child(div().absolute().left(0).top(0).w_full().h(strip).border_b(1).border_color(ctx.soft)
      .flex().items_center().justify_center().text_size(ctx.fs).text_color(ctx.line).truncate().child(sh.name));
  }
  const fit = Math.max(1, Math.floor((b.h - 8 * ctx.s) / (ctx.fs * 1.05)));
  const chars = [...sh.name];
  const shown = chars.length > fit ? [...chars.slice(0, Math.max(0, fit - 1)), "…"] : chars;
  return el.child(
    v_flex().absolute().left(0).top(0).h_full().w(strip).border_r(1).border_color(ctx.soft)
      .items_center().justify_center().text_size(ctx.fs).line_height(1.05).text_color(ctx.line)
      .children(shown.map((c, i) => div().id(`s-${sh.id}-c${i}`).child(c === " " ? " " : c))),
  );
}

function expandedSub(sh, b, ctx) {
  return div().id(`s-${sh.id}`).absolute().left(b.x).top(b.y).w(b.w).h(b.h).rounded(10 * ctx.s).border(1).border_color(ctx.line)
    .when(ctx.text && !!sh.name, (el) => el.child(div().absolute().left(8 * ctx.s).top(5 * ctx.s).text_size(ctx.fs).text_color(ctx.line).child(sh.name)));
}

function task(sh, b, ctx) {
  const { s } = ctx;
  const thick = sh.type === "callActivity";
  const el = div().id(`s-${sh.id}`).absolute().left(b.x).top(b.y).w(b.w).h(b.h).rounded(10 * s)
    .border(thick ? clamp(3.5 * s, 2, 6) : clamp(1.5 * s, 1, 3)).border_color(ctx.line).bg(ctx.fill)
    .flex().items_center().justify_center().px(6 * s).overflow_hidden();
  const kids = [];
  if (ctx.text && sh.name) {
    kids.push(div().w_full().text_size(ctx.fs * 1.09).line_height(1.15).text_center().whitespace_normal().text_color(ctx.line).child(sh.name));
  }
  const m = 15 * s;
  if (m >= 6) {
    const icon = taskIcon(sh.type, m, ctx);
    if (icon) kids.push(icon.left(5 * s).top(5 * s));
    const bottom = bottomMarkers(sh, 12 * s, ctx);
    if (bottom.length) {
      const total = bottom.length * 12 * s + (bottom.length - 1) * 4 * s;
      bottom.forEach((mk, i) => kids.push(mk.left((b.w - total) / 2 + i * 16 * s).top(b.h - 17 * s)));
    }
  }
  return el.children(kids);
}

function taskIcon(type, m, ctx) {
  const w = clamp(m / 13, 0.8, 2);
  switch (type) {
    case "userTask": {
      const p = circle(PathBuilder.stroke(w), m * 0.5, m * 0.3, m * 0.2)
        .move_to(m * 0.1, m * 0.95).cubic_bezier_to(m * 0.9, m * 0.95, m * 0.1, m * 0.5, m * 0.9, m * 0.5);
      return boxed(p.build(), ctx.line, m, m);
    }
    case "serviceTask": {
      let p = circle(PathBuilder.stroke(w), m / 2, m / 2, m * 0.3);
      p = circle(p, m / 2, m / 2, m * 0.1);
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        p = p.move_to(m / 2 + Math.cos(a) * m * 0.3, m / 2 + Math.sin(a) * m * 0.3)
          .line_to(m / 2 + Math.cos(a) * m * 0.46, m / 2 + Math.sin(a) * m * 0.46);
      }
      return boxed(p.build(), ctx.line, m, m);
    }
    case "businessRuleTask": {
      const p = PathBuilder.stroke(w).add_polygon(frac([[0.05, 0.15], [0.95, 0.15], [0.95, 0.85], [0.05, 0.85]], m), true)
        .move_to(m * 0.05, m * 0.38).line_to(m * 0.95, m * 0.38)
        .move_to(m * 0.05, m * 0.62).line_to(m * 0.95, m * 0.62)
        .move_to(m * 0.3, m * 0.38).line_to(m * 0.3, m * 0.85);
      return boxed(p.build(), ctx.line, m, m);
    }
    case "scriptTask": {
      const p = PathBuilder.stroke(w).add_polygon(frac([[0.2, 0.1], [0.85, 0.1], [0.8, 0.9], [0.15, 0.9]], m), true)
        .move_to(m * 0.3, m * 0.35).line_to(m * 0.7, m * 0.35)
        .move_to(m * 0.28, m * 0.55).line_to(m * 0.68, m * 0.55)
        .move_to(m * 0.26, m * 0.75).line_to(m * 0.62, m * 0.75);
      return boxed(p.build(), ctx.line, m, m);
    }
    case "sendTask":
    case "receiveTask":
      return envelope(m, w, type === "sendTask", ctx);
    default:
      return null;
  }
}

function envelope(m, w, filled, ctx) {
  const box = frac([[0.05, 0.2], [0.95, 0.2], [0.95, 0.8], [0.05, 0.8]], m);
  const flap = (b) => b.move_to(m * 0.05, m * 0.2).line_to(m * 0.5, m * 0.52).line_to(m * 0.95, m * 0.2);
  if (!filled) return boxed(flap(PathBuilder.stroke(w).add_polygon(box, true)).build(), ctx.line, m, m);
  return div().absolute().w(m).h(m)
    .child(boxed(PathBuilder.fill().add_polygon(box, true).build(), ctx.line, m, m))
    .child(boxed(flap(PathBuilder.stroke(w)).build(), ctx.fill, m, m));
}

function bottomMarkers(sh, m, ctx) {
  const w = clamp(m / 8, 1, 2.5);
  const out = [];
  if (sh.loop === "parallel" || sh.loop === "sequential") {
    let p = PathBuilder.stroke(w);
    for (const f of [0.2, 0.5, 0.8]) {
      p = sh.loop === "parallel" ? p.move_to(m * f, m * 0.1).line_to(m * f, m * 0.9) : p.move_to(m * 0.1, m * f).line_to(m * 0.9, m * f);
    }
    out.push(boxed(p.build(), ctx.line, m, m));
  } else if (sh.loop === "loop") {
    const r = m * 0.38;
    const p = PathBuilder.stroke(w).move_to(m * 0.5 - r * 0.7, m * 0.5 + r * 0.7).arc_to(r, r, 0, true, true, m * 0.5 + r * 0.7, m * 0.5 + r * 0.7);
    out.push(boxed(p.build(), ctx.line, m, m));
  }
  if (sh.kind === "subprocess" && !sh.expanded) {
    const p = PathBuilder.stroke(w).add_polygon(frac([[0, 0], [1, 0], [1, 1], [0, 1]], m), true)
      .move_to(m * 0.5, m * 0.2).line_to(m * 0.5, m * 0.8).move_to(m * 0.2, m * 0.5).line_to(m * 0.8, m * 0.5);
    out.push(boxed(p.build(), ctx.line, m, m));
  }
  return out;
}

function event(sh, b, ctx) {
  const { s } = ctx;
  const d = b.w;
  const thin = clamp(1.5 * s, 1, 3);
  const el = div().id(`s-${sh.id}`).absolute().left(b.x).top(b.y).w(d).h(d).rounded(d / 2).bg(ctx.bg).border_color(ctx.line);
  const dashed = (x) => (sh.interrupting ? x : x.border_dashed());
  const bw = sh.type === "endEvent" ? clamp(3.5 * s, 2, 6) : thin;
  let out;
  if (sh.type === "startEvent") out = dashed(el.border(bw));
  else if (sh.type === "endEvent") out = el.border(bw);
  else {
    const gap = 3 * s;
    out = dashed(el.border(thin)).child(
      dashed(div().absolute().left(gap).top(gap).w(d - 2 * gap - 2 * thin).h(d - 2 * gap - 2 * thin).rounded(d / 2).border(thin).border_color(ctx.line)),
    );
  }
  const filled = sh.type === "endEvent" || sh.type === "intermediateThrowEvent";
  const mark = sh.event && d >= 8 ? eventMarker(sh.event, d, filled, bw, ctx) : null;
  return mark ? out.child(mark) : out;
}

function eventMarker(kind, d, filled, bw, ctx) {
  const w = clamp(d / 24, 0.8, 2.5);
  // Children start inside the border; draw in the whole circle's box.
  const at = (p, color = ctx.line) => boxed(p.build(), color, d, d, -bw, -bw);
  const shape = (pts) => at((filled ? PathBuilder.fill() : PathBuilder.stroke(w)).add_polygon(frac(pts, d), true));
  switch (kind) {
    case "message": {
      const box = frac([[0.28, 0.34], [0.72, 0.34], [0.72, 0.66], [0.28, 0.66]], d);
      const flap = (b) => b.move_to(d * 0.28, d * 0.34).line_to(d * 0.5, d * 0.52).line_to(d * 0.72, d * 0.34);
      if (!filled) return at(flap(PathBuilder.stroke(w).add_polygon(box, true)));
      return div().absolute().left(0).top(0)
        .child(at(PathBuilder.fill().add_polygon(box, true)))
        .child(at(flap(PathBuilder.stroke(w)), ctx.bg));
    }
    case "timer":
      return at(circle(PathBuilder.stroke(w), d / 2, d / 2, d * 0.27)
        .move_to(d * 0.5, d * 0.5).line_to(d * 0.5, d * 0.32)
        .move_to(d * 0.5, d * 0.5).line_to(d * 0.63, d * 0.5));
    case "escalation": return shape([[0.5, 0.24], [0.68, 0.72], [0.5, 0.56], [0.32, 0.72]]);
    case "error": return shape([[0.3, 0.72], [0.42, 0.3], [0.56, 0.54], [0.7, 0.28], [0.58, 0.7], [0.44, 0.46]]);
    case "signal": return shape([[0.5, 0.26], [0.74, 0.68], [0.26, 0.68]]);
    case "link": return shape([[0.28, 0.42], [0.52, 0.42], [0.52, 0.3], [0.74, 0.5], [0.52, 0.7], [0.52, 0.58], [0.28, 0.58]]);
    case "terminate": return at(circle(PathBuilder.fill(), d / 2, d / 2, d * 0.28));
    case "compensate": return shape([[0.26, 0.5], [0.48, 0.34], [0.48, 0.5], [0.7, 0.34], [0.7, 0.66], [0.48, 0.5], [0.48, 0.66]]);
    case "cancel":
      return at(PathBuilder.stroke(w * 2).move_to(d * 0.33, d * 0.33).line_to(d * 0.67, d * 0.67).move_to(d * 0.67, d * 0.33).line_to(d * 0.33, d * 0.67));
    case "conditional": {
      let p = PathBuilder.stroke(w).add_polygon(frac([[0.32, 0.28], [0.68, 0.28], [0.68, 0.72], [0.32, 0.72]], d), true);
      for (const f of [0.38, 0.48, 0.58, 0.66]) p = p.move_to(d * 0.38, d * f).line_to(d * 0.62, d * f);
      return at(p);
    }
    default: return null;
  }
}

function gateway(sh, b, ctx) {
  const { w, h } = b;
  const diamond = [["50%", "0%"], ["100%", "50%"], ["50%", "100%"], ["0%", "50%"]];
  const kids = [
    boxed(PathBuilder.fill().add_polygon(diamond, true).build(), ctx.bg, w, h),
    boxed(PathBuilder.stroke(ctx.sw).add_polygon(diamond, true).build(), ctx.line, w, h),
  ];
  const mw = clamp(w / 14, 1.2, 5);
  const lines = (pairs) => {
    let p = PathBuilder.stroke(mw);
    for (const [[x1, y1], [x2, y2]] of pairs) p = p.move_to(x1 * w, y1 * h).line_to(x2 * w, y2 * h);
    return boxed(p.build(), ctx.line, w, h);
  };
  const plus = [[[0.5, 0.27], [0.5, 0.73]], [[0.27, 0.5], [0.73, 0.5]]];
  const cross = [[[0.35, 0.35], [0.65, 0.65]], [[0.65, 0.35], [0.35, 0.65]]];
  switch (sh.type) {
    case "exclusiveGateway": if (sh.markerVisible) kids.push(lines(cross)); break;
    case "parallelGateway": kids.push(lines(plus)); break;
    case "complexGateway": kids.push(lines([...plus, [[0.34, 0.34], [0.66, 0.66]], [[0.66, 0.34], [0.34, 0.66]]])); break;
    case "inclusiveGateway": kids.push(boxed(circle(PathBuilder.stroke(mw), w / 2, h / 2, w * 0.22).build(), ctx.line, w, h)); break;
    case "eventBasedGateway": {
      let p = circle(PathBuilder.stroke(clamp(w / 40, 0.8, 2)), w / 2, h / 2, w * 0.27);
      p = circle(p, w / 2, h / 2, w * 0.22);
      const pent = [0, 1, 2, 3, 4].map((k) => {
        const a = -Math.PI / 2 + (k * 2 * Math.PI) / 5;
        return [w / 2 + Math.cos(a) * w * 0.13, h / 2 + Math.sin(a) * h * 0.13];
      });
      kids.push(boxed(p.add_polygon(pent, true).build(), ctx.line, w, h));
      break;
    }
  }
  return div().id(`s-${sh.id}`).absolute().left(b.x).top(b.y).w(w).h(h).children(kids);
}

function annotation(sh, b, ctx) {
  const { s } = ctx;
  const arm = Math.min(15 * s, b.w);
  const bracket = PathBuilder.stroke(clamp(s, 1, 2)).move_to(arm, 0).line_to(0, 0).line_to(0, b.h).line_to(arm, b.h);
  return div().id(`s-${sh.id}`).absolute().left(b.x).top(b.y).w(b.w).h(b.h)
    .child(boxed(bracket.build(), ctx.line, b.w, b.h))
    .when(ctx.text && !!sh.text, (el) => el.child(
      div().absolute().left(5 * s).top(3 * s).w(b.w - 5 * s).text_size(ctx.fs).line_height(1.15).whitespace_normal().text_color(ctx.line).child(sh.text),
    ));
}

function datastore(sh, b, ctx) {
  const { w, h } = b;
  const ry = h * 0.12;
  const outline = (p) => p.move_to(0, ry).arc_to(w / 2, ry, 0, false, true, w, ry).line_to(w, h - ry)
    .arc_to(w / 2, ry, 0, false, true, 0, h - ry).close();
  let rims = PathBuilder.stroke(ctx.sw);
  rims = outline(rims);
  for (const k of [0, 1, 2]) {
    const y = ry + k * ry * 0.7;
    rims = rims.move_to(0, y).arc_to(w / 2, ry, 0, false, false, w, y);
  }
  return div().id(`s-${sh.id}`).absolute().left(b.x).top(b.y).w(w).h(h)
    .child(boxed(outline(PathBuilder.fill()).build(), ctx.fill, w, h))
    .child(boxed(rims.build(), ctx.line, w, h));
}

function dataobject(sh, b, ctx) {
  const { w, h } = b;
  const fold = Math.min(w, h) * 0.3;
  const page = [[0, 0], [w - fold, 0], [w, fold], [w, h], [0, h]];
  return div().id(`s-${sh.id}`).absolute().left(b.x).top(b.y).w(w).h(h)
    .child(boxed(PathBuilder.fill().add_polygon(page, true).build(), ctx.fill, w, h))
    .child(boxed(PathBuilder.stroke(ctx.sw).add_polygon(page, true).move_to(w - fold, 0).line_to(w - fold, fold).line_to(w, fold).build(), ctx.line, w, h));
}

// Edges: one stroked path per line style plus one filled path for arrowheads,
// so a diagram with hundreds of flows is a handful of native draws.
function edges(list, X, Y, ctx, onScreen) {
  const { s } = ctx;
  const styles = {
    solid: { b: PathBuilder.stroke(ctx.sw), n: 0, color: ctx.line },
    dashed: { b: PathBuilder.stroke(ctx.sw).dash_array([Math.max(6 * s, 3), Math.max(4 * s, 2)]), n: 0, color: ctx.line },
    dotted: { b: PathBuilder.stroke(clamp(s, 1, 2)).dash_array([Math.max(2 * s, 1.5), Math.max(3 * s, 2)]), n: 0, color: ctx.soft },
  };
  let heads = PathBuilder.fill();
  let headCount = 0;
  const len = clamp(11 * s, 4, 22);
  const half = len * 0.36;

  for (const e of list) {
    const pts = e.points.map((p) => [X(p.x), Y(p.y)]);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of pts) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
    if (!onScreen(minX - len, minY - len, maxX - minX + 2 * len, maxY - minY + 2 * len)) continue;

    const style = e.type === "messageFlow" ? styles.dashed : e.type === "sequenceFlow" ? styles.solid : styles.dotted;
    let b = style.b.move_to(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) b = b.line_to(pts[i][0], pts[i][1]);
    style.b = b;
    style.n++;

    if (e.isDefault) {
      const [[x0, y0], [x1, y1]] = pts;
      const L = Math.hypot(x1 - x0, y1 - y0) || 1;
      const ux = (x1 - x0) / L, uy = (y1 - y0) / L;
      const cx = x0 + ux * 10 * s, cy = y0 + uy * 10 * s;
      // A slash across the start, tilted 45° from the line.
      const dx = (ux - uy) * 4 * s, dy = (uy + ux) * 4 * s;
      styles.solid.b = styles.solid.b.move_to(cx - dx, cy - dy).line_to(cx + dx, cy + dy);
    }
    if (e.directed && len >= 4) {
      const [x1, y1] = pts[pts.length - 2];
      const [x2, y2] = pts[pts.length - 1];
      const L = Math.hypot(x2 - x1, y2 - y1) || 1;
      const ux = (x2 - x1) / L, uy = (y2 - y1) / L;
      const bx = x2 - ux * len, by = y2 - uy * len;
      heads = heads.add_polygon([[x2, y2], [bx - uy * half, by + ux * half], [bx + uy * half, by - ux * half]], true);
      headCount++;
    }
  }
  const out = [];
  for (const st of Object.values(styles)) if (st.n) out.push(layer(st.b.build(), st.color));
  if (headCount) out.push(layer(heads.build(), ctx.line));
  return out;
}

const translucent = (color, alpha) => (/^#[0-9a-fA-F]{6}$/.test(color) ? color + alpha : color);

// The selected element in the accent colour, and its flows in a lighter one.
function highlight(model, { id, related }, X, Y, ctx) {
  const { s, t } = ctx;
  const out = [];
  const polyline = (b, e) => {
    b = b.move_to(X(e.points[0].x), Y(e.points[0].y));
    for (const p of e.points.slice(1)) b = b.line_to(X(p.x), Y(p.y));
    return b;
  };

  let near = PathBuilder.stroke(ctx.sw + 1.5);
  let nearCount = 0;
  for (const e of model.edges) {
    if (e.id !== id && related.has(e.id)) { near = polyline(near, e); nearCount++; }
  }
  if (nearCount) out.push(layer(near.build(), translucent(t.accent, "88")));

  const edge = model.edges.find((e) => e.id === id);
  if (edge) {
    out.push(layer(polyline(PathBuilder.stroke(ctx.sw + 2), edge).build(), t.accent));
    return out;
  }
  const sh = model.shapes.find((x) => x.id === id);
  if (!sh) return out;
  const pad = 4;
  const b = { x: X(sh.x) - pad, y: Y(sh.y) - pad, w: sh.w * s + 2 * pad, h: sh.h * s + 2 * pad };
  const w = 2.5;
  if (sh.kind === "gateway") {
    const diamond = [["50%", "0%"], ["100%", "50%"], ["50%", "100%"], ["0%", "50%"]];
    out.push(boxed(PathBuilder.stroke(w).add_polygon(diamond, true).build(), t.accent, b.w, b.h, b.x, b.y));
  } else {
    const radius = sh.kind === "event" ? b.w / 2 : sh.kind === "task" || sh.kind === "subprocess" ? 10 * s + pad : 2;
    out.push(div().id("selection").absolute().left(b.x).top(b.y).w(b.w).h(b.h).rounded(radius).border(w).border_color(t.accent));
  }
  return out;
}
