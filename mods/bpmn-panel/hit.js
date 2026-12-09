// Which element is at a point, in diagram coordinates. Native lines can't take
// clicks, so selection is worked out here rather than on the drawn elements.

const CONTAINERS = new Set(["pool", "lane", "group"]);
const isContainer = (s) => CONTAINERS.has(s.kind) || (s.kind === "subprocess" && s.expanded);

function inShape(s, x, y) {
  if (x < s.x || y < s.y || x > s.x + s.w || y > s.y + s.h) return false;
  const dx = Math.abs(x - (s.x + s.w / 2)) / (s.w / 2);
  const dy = Math.abs(y - (s.y + s.h / 2)) / (s.h / 2);
  if (s.kind === "event") return dx * dx + dy * dy <= 1;
  if (s.kind === "gateway") return dx + dy <= 1;
  return true;
}

const inBox = (b, x, y) => !!b && x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h;

function segmentDistance(x, y, a, b) {
  const vx = b.x - a.x, vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  const t = len2 ? Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / len2)) : 0;
  return Math.hypot(x - (a.x + t * vx), y - (a.y + t * vy));
}

/**
 * The id at (x, y), or null. Flow elements and their labels beat arrows,
 * arrows beat containers; `tolerance` is how near an arrow counts, in diagram units.
 */
export function hitTest(model, x, y, tolerance) {
  const shapes = model.shapes;
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (isContainer(s)) continue;
    if (inShape(s, x, y) || inBox(s.label, x, y)) return s.id;
  }
  let best = null;
  let bestD = tolerance;
  for (const e of model.edges) {
    if (inBox(e.label, x, y)) return e.id;
    for (let k = 1; k < e.points.length; k++) {
      const d = segmentDistance(x, y, e.points[k - 1], e.points[k]);
      if (d <= bestD) { bestD = d; best = e.id; }
    }
  }
  if (best) return best;
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (isContainer(s) && inShape(s, x, y)) return s.id;
  }
  return null;
}
