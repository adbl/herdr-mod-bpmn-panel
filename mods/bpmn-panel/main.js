import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { theme, settings, props, shared, setShared, readTextFile, watchFolder, pickFiles, nextCommand, checking, panes, run } from "herdr";
import { parseXml } from "./xml.js";
import { buildModel } from "./model.js";
import { drawDiagram } from "./draw.js";
import { hitTest } from "./hit.js";
import { describe } from "./inspect.js";

const MIN_SCALE = 0.05;
const MAX_SCALE = 8;
const FIT_PAD = 40;
// Initial panel sizes, as shares of the viewer; a size dragged to is kept instead.
const PANEL_WIDTH_SHARE = 0.2;
const PANEL_MIN = 220;
const PANEL_MAX = 600;
// Shared so every viewer opens its panel at the width last dragged to.
const WIDTH_KEY = "bpmn-panel.panelWidth";
const HEIGHT_KEY = "bpmn-panel.panelHeight";
const DOCK_KEY = "bpmn-panel.panelDock";
const PANEL_HEIGHT_SHARE = 0.15;
const PANEL_MIN_HEIGHT = 110;
const BOTTOM_HEADER_WIDTH = 220;

const escapeMarkdown = (text) => text.replace(/[\\`*_{}\[\]()#+\-.!|<>~]/g, "\\$&");
// A press that moves less than this (window px) is a click, not a pan.
const CLICK_SLOP = 4;

const dirname = (p) => p.replace(/[\\/][^\\/]*$/, "") || "/";
const basename = (p) => p.replace(/^.*[\\/]/, "");

export default class BpmnViewer extends View {
  init(_props, cx) {
    this.file = props()?.file ?? null;
    this.machine = props()?.on ?? null;
    // An element to open on, once the diagram and the pane size are known.
    this.initialSelect = props()?.select ?? null;
    this.model = null;
    this.error = null;
    this.cam = null;
    this.size = null;
    this.drag = null;
    this.selected = null;
    this.related = new Set();
    this.panelHidden = false;
    this.showAttrs = false;
    this.panelWidth = Number(shared(WIDTH_KEY)) || null;
    this.panelHeight = Number(shared(HEIGHT_KEY)) || null;
    this.rootSize = null;
    this.resizing = null;
    this.watch = null;
    this.closed = false;
    this.focus = cx.focus_handle();

    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (this.closed) return;
        this.command(c, cx);
        cx.notify();
      }
    });
    if (this.file) this.open(this.file, cx);
  }

  async close() {
    this.closed = true;
    this.watch?.cancel();
  }

  command(c, cx) {
    switch (c) {
      case "focus": this.focus.focus(); break;
      case "fit": this.fit(); break;
      case "zoom_in": this.zoomBy(1.25); break;
      case "zoom_out": this.zoomBy(0.8); break;
      case "reload": if (this.file) this.load(cx); break;
      case "open": this.pick(cx); break;
      case "select_next": this.step(1); break;
      case "select_prev": this.step(-1); break;
      case "reset_panel": this.resetPanel(); break;
      case "toggle_dock": this.toggleDock(); break;
    }
  }

  open(file, cx) {
    this.file = file;
    this.cam = null;
    this.load(cx);
    this.startWatch(cx);
  }

  load(cx) {
    const file = this.file;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(file, { on: this.machine });
        if (text == null) throw new Error("File not found");
        const model = buildModel(parseXml(text));
        if (file !== this.file) return;
        this.model = model;
        this.error = model.error ?? null;
        if (this.selected && !model.byId.has(this.selected)) this.select(null);
        else if (this.selected) this.select(this.selected);
        if (!this.cam) this.fit();
        this.openOnSelection();
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  // Reload when the file changes on disk (here only: remote folders can't be watched).
  startWatch(cx) {
    this.watch?.cancel();
    if (this.machine || checking()) return;
    const file = this.file;
    const dir = dirname(file);
    cx.spawn(async (cx) => {
      while (!this.closed && this.file === file) {
        let changed;
        try {
          this.watch = watchFolder(dir);
          changed = await this.watch;
        } catch {
          return;
        }
        if (this.closed || this.file !== file) return;
        if (changed.some((p) => p === file || p === dir)) this.load(cx);
      }
    });
  }

  pick(cx) {
    cx.spawn(async (cx) => {
      const files = await pickFiles({ prompt: "Open a BPMN diagram", multiple: false });
      if (!files?.length) return;
      this.machine = null;
      this.open(files[0], cx);
      cx.notify();
    });
  }

  // ---- camera: screen = model * s + t

  fit() {
    const b = this.model?.bounds;
    if (!b || !this.size) return;
    const { width: W, height: H } = this.size;
    const s = Math.min((W - 2 * FIT_PAD) / Math.max(b.w, 1), (H - 2 * FIT_PAD) / Math.max(b.h, 1), 1.5);
    const sc = Math.max(MIN_SCALE, s);
    this.cam = { s: sc, tx: (W - b.w * sc) / 2 - b.x * sc, ty: (H - b.h * sc) / 2 - b.y * sc };
  }

  zoomAt(factor, px, py) {
    if (!this.cam) return;
    const { s, tx, ty } = this.cam;
    const s2 = Math.min(MAX_SCALE, Math.max(MIN_SCALE, s * factor));
    const k = s2 / s;
    this.cam = { s: s2, tx: px - (px - tx) * k, ty: py - (py - ty) * k };
  }

  zoomBy(factor) {
    if (!this.size) return;
    this.zoomAt(factor, this.size.width / 2, this.size.height / 2);
  }

  panBy(dx, dy) {
    if (!this.cam) return;
    this.cam = { ...this.cam, tx: this.cam.tx + dx, ty: this.cam.ty + dy };
  }

  // Event positions are window px; layout is in px before the app's zoom.
  zoom() {
    return Number(settings()?.zoom) || 1;
  }

  // ---- input

  onWheel(e, cx) {
    const z = this.zoom();
    if (e.modifiers.platform || e.modifiers.control) {
      const p = e.local_position ?? { x: (this.size?.width ?? 0) * z / 2, y: (this.size?.height ?? 0) * z / 2 };
      this.zoomAt(Math.exp((e.delta.y / z) * 0.004), p.x / z, p.y / z);
    } else {
      this.panBy(e.delta.x / z, e.delta.y / z);
    }
    cx.notify();
  }

  onPinch(e, cx) {
    const z = this.zoom();
    const p = e.local_position;
    if (p) this.zoomAt(1 + e.delta, p.x / z, p.y / z);
    else this.zoomBy(1 + e.delta);
    cx.notify();
  }

  onMouseDown(e, cx) {
    this.focus.focus();
    if (e.click_count === 2) {
      // Double-click focuses an element, up to 100%; on empty space it fits the diagram.
      const hit = this.hitAt(e.local_position);
      if (hit) this.focusOn(hit, 1);
      else this.fit();
      this.drag = null;
    } else if (this.cam) {
      this.drag = { x: e.position.x, y: e.position.y, tx: this.cam.tx, ty: this.cam.ty, local: e.local_position, moved: false };
    }
    cx.notify();
  }

  hitAt(local) {
    if (!local || !this.cam || !this.model) return null;
    const z = this.zoom();
    const { s, tx, ty } = this.cam;
    return hitTest(this.model, (local.x / z - tx) / s, (local.y / z - ty) / s, 6 / s);
  }

  onMouseUp(cx) {
    const d = this.drag;
    this.drag = null;
    if (d && !d.moved && d.local && this.cam) {
      const hit = this.hitAt(d.local);
      // Clicking the selection again lets go of it, which also closes the panel.
      this.select(hit === this.selected ? null : hit);
    }
    cx.notify();
  }

  // ---- selection

  select(id) {
    this.selected = id;
    this.related = new Set(
      id ? this.model.edges.filter((e) => e.source === id || e.target === id).map((e) => e.id) : [],
    );
  }

  /** Moves the selection through flow elements, left to right. */
  step(dir) {
    if (!this.model) return;
    const order = this.model.shapes
      .filter((x) => !["pool", "lane", "group"].includes(x.kind))
      .sort((a, b) => a.x - b.x || a.y - b.y)
      .map((x) => x.id);
    if (!order.length) return;
    const i = order.indexOf(this.selected);
    this.reveal(order[i < 0 ? (dir > 0 ? 0 : order.length - 1) : (i + dir + order.length) % order.length]);
  }

  /** Selects from the panel, panning the element into view if it's off screen. */
  reveal(id) {
    this.select(id);
    this.keepVisible(id);
  }

  /** Selects the `select` prop's element and centres it: readable in a large diagram, whole if it's big. */
  openOnSelection() {
    const id = this.initialSelect;
    if (!id || !this.model || !this.cam || !this.size) return;
    this.initialSelect = null;
    if (this.model.byId.has(id)) this.focusOn(id, Math.max(this.cam.s, 0.8));
  }

  /** Selects `id` and centres it at scale `want`, or smaller if that's what it takes to show it whole. */
  focusOn(id, want) {
    if (!this.cam || !this.size) return;
    const sh = this.model.shapes.find((x) => x.id === id);
    const e = this.model.edges.find((x) => x.id === id);
    const pts = sh ? [{ x: sh.x, y: sh.y }, { x: sh.x + sh.w, y: sh.y + sh.h }] : e ? e.points : [];
    if (!pts.length) return;
    const panelShown = !!this.selected && !this.panelHidden;
    this.select(id);
    const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x));
    const y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
    // A panel opening with this selection will take part of the canvas.
    let { width: W, height: H } = this.size;
    if (!panelShown && !this.panelHidden) {
      if (this.dock() === "bottom") H -= this.panelHeight || Math.max(PANEL_MIN_HEIGHT, Math.round((this.rootSize?.height ?? H) * PANEL_HEIGHT_SHARE));
      else W -= this.panelWidth || Math.round(W * PANEL_WIDTH_SHARE);
    }
    // More than the 24 px keepVisible margin, so it leaves this view alone.
    const pad = 32;
    const fits = Math.min((W - 2 * pad) / Math.max(x1 - x0, 1), (H - 2 * pad) / Math.max(y1 - y0, 1));
    const s = Math.max(MIN_SCALE, Math.min(want, fits));
    this.cam = { s, tx: W / 2 - ((x0 + x1) / 2) * s, ty: H / 2 - ((y0 + y1) / 2) * s };
  }

  /** Pans `id` just into view if any of it is off screen. */
  keepVisible(id) {
    const sh = this.model.shapes.find((x) => x.id === id);
    const e = this.model.edges.find((x) => x.id === id);
    const pts = sh ? [{ x: sh.x, y: sh.y }, { x: sh.x + sh.w, y: sh.y + sh.h }] : e ? e.points : [];
    if (!pts.length || !this.cam || !this.size) return;
    const { s, tx, ty } = this.cam;
    const xs = pts.map((p) => p.x * s + tx);
    const ys = pts.map((p) => p.y * s + ty);
    // Pan only as far as needed, keeping a small margin; something too big to fit starts at the top left.
    const margin = 24;
    const shift = (lo, hi, size) => {
      if (lo < margin || hi - lo > size - 2 * margin) return margin - lo;
      if (hi > size - margin) return size - margin - hi;
      return 0;
    };
    const dx = shift(Math.min(...xs), Math.max(...xs), this.size.width);
    const dy = shift(Math.min(...ys), Math.max(...ys), this.size.height);
    if (dx || dy) this.panBy(dx, dy);
  }

  onWindowMove(e, cx) {
    if (!this.drag) return;
    if (e.pressed_button !== "left") {
      this.drag = null;
      cx.notify();
      return;
    }
    if (Math.hypot(e.position.x - this.drag.x, e.position.y - this.drag.y) < CLICK_SLOP && !this.drag.moved) return;
    this.drag.moved = true;
    const z = this.zoom();
    this.cam = { ...this.cam, tx: this.drag.tx + (e.position.x - this.drag.x) / z, ty: this.drag.ty + (e.position.y - this.drag.y) / z };
    cx.notify();
  }

  onKey(e, cx) {
    const step = 60;
    switch (e.keystroke) {
      case "0": this.fit(); break;
      case "=": case "+": case "shift-=": this.zoomBy(1.25); break;
      case "-": this.zoomBy(0.8); break;
      case "left": this.panBy(step, 0); break;
      case "right": this.panBy(-step, 0); break;
      case "up": this.panBy(0, step); break;
      case "down": this.panBy(0, -step); break;
      case "r": if (this.file) this.load(cx); break;
      case "o": this.pick(cx); break;
      case "tab": this.step(1); break;
      case "shift-tab": this.step(-1); break;
      case "d": this.toggleDock(); break;
      case "a": if (this.selected) this.showAttrs = !this.showAttrs; break;
      case "i": this.panelHidden = !this.panelHidden; break;
      case "escape":
        if (!this.selected) return;
        this.select(null);
        break;
      default: return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  // ---- view

  render() {
    // The pane header shows the mod's folder name for an unnamed pane.
    for (const p of panes()) if (p.mod === "bpmn-panel" && !p.name) run("pane.rename", { pane: p.pane, name: "BPMN" });
    const t = theme();
    const root = v_flex().id("root").size_full().overflow_hidden().bg(t.background).text_color(t.foreground)
      .track_focus(this.focus)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .on_size_change((size, cx) => {
        this.rootSize = size;
        if (!shared(WIDTH_KEY)) this.panelWidth = Math.max(PANEL_MIN, Math.round(size.width * PANEL_WIDTH_SHARE));
        cx.notify();
      })
      .when(this.resizing?.axis === "x", (el) => el.cursor_col_resize())
      .when(this.resizing?.axis === "y", (el) => el.cursor_row_resize())
      .on_window_mouse_move((e, cx) => this.onResize(e, cx))
      .on_window_mouse_up("left", (_e, cx) => {
        if (!this.resizing) return;
        if (this.resizing.axis === "x") setShared(WIDTH_KEY, this.panelWidth);
        else setShared(HEIGHT_KEY, this.panelHeight);
        this.resizing = null;
        cx.notify();
      });
    const canvas = div().id("canvas").relative().flex_1().h_full().overflow_hidden()
      .on_size_change((size, cx) => {
        const first = !this.size;
        this.size = size;
        if (first || !this.cam) { this.fit(); this.openOnSelection(); }
        // The panel opening shrinks the canvas; don't leave the selection under it.
        else if (this.selected) this.keepVisible(this.selected);
        cx.notify();
      });
    const area = (...kids) => h_flex().id("area").flex_1().min_h(0).w_full().children(kids);

    if (!this.file) return root.child(area(canvas.child(this.empty(t))));
    if (this.error && !this.model?.shapes?.length) return root.child(area(canvas.child(this.problem(t))));
    if (!this.model || !this.cam || !this.size) return root.child(area(canvas));

    const selection = this.selected ? { id: this.selected, related: this.related } : null;
    const info = this.selected && !this.panelHidden ? describe(this.model, this.selected) : null;
    const bottom = this.dock() === "bottom";
    const diagram = canvas
      .when(!!this.drag?.moved, (el) => el.cursor_grabbing())
      .on_scroll_wheel((e, cx) => this.onWheel(e, cx))
      .on_pinch((e, cx) => this.onPinch(e, cx))
      .on_mouse_down("left", (e, cx) => this.onMouseDown(e, cx))
      .on_window_mouse_move((e, cx) => this.onWindowMove(e, cx))
      .on_window_mouse_up("left", (_e, cx) => { if (this.drag) this.onMouseUp(cx); })
      .children(drawDiagram(this.model, this.cam, this.size, t, selection))
      .child(this.toolbar(t));
    return root
      .child(info && !bottom ? area(diagram, this.sidePanel(info, t)) : area(diagram))
      .when(!!info && bottom, (el) => el.child(this.bottomPanel(info, t)));
  }

  /** Back to the initial panel sizes, for every viewer. */
  resetPanel() {
    setShared(WIDTH_KEY, null);
    setShared(HEIGHT_KEY, null);
    this.panelHeight = null;
    if (this.rootSize) this.panelWidth = Math.max(PANEL_MIN, Math.round(this.rootSize.width * PANEL_WIDTH_SHARE));
  }

  dock() {
    return shared(DOCK_KEY) === "right" ? "right" : "bottom";
  }

  toggleDock() {
    setShared(DOCK_KEY, this.dock() === "bottom" ? "right" : "bottom");
  }

  /** The bottom panel's height: the last one dragged to, else a share of the viewer. */
  height() {
    if (this.panelHeight) return this.panelHeight;
    const total = this.rootSize?.height ?? 0;
    return Math.max(PANEL_MIN_HEIGHT, Math.round(total * PANEL_HEIGHT_SHARE));
  }

  onResize(e, cx) {
    const r = this.resizing;
    if (!r) return;
    if (e.pressed_button !== "left") { this.resizing = null; cx.notify(); return; }
    const z = this.zoom();
    if (r.axis === "x") {
      const total = (this.size?.width ?? 0) + this.panelWidth;
      // Leave the diagram at least 200 px.
      const max = Math.max(PANEL_MIN, Math.min(PANEL_MAX, total - 200));
      this.panelWidth = Math.round(Math.min(max, Math.max(PANEL_MIN, r.size - (e.position.x - r.start) / z)));
    } else {
      const total = this.rootSize?.height ?? 0;
      const max = Math.max(PANEL_MIN_HEIGHT, total - 150);
      this.panelHeight = Math.round(Math.min(max, Math.max(PANEL_MIN_HEIGHT, r.size - (e.position.y - r.start) / z)));
    }
    cx.notify();
  }

  // The pieces both panel layouts are made of.
  parts(info, t, labelCap) {
    const link = (id, label, key) => div().id(key).min_w(0).whitespace_normal().text_color(t.accent).cursor_pointer()
      .hover((s) => s.underline())
      .on_click((_e, cx) => { this.reveal(id); cx.notify(); })
      .child(label);
    // The label column fits its longest label, up to `labelCap`; longer text wraps.
    const labelWidth = (labels) => Math.min(Math.max(...labels.map((l) => l.length), 2) * 8 + 6, labelCap);
    const rows = (pairs, key) => {
      const w = labelWidth(pairs.map(([l]) => l));
      return v_flex().gap(6).w_full().children(pairs.map(([label, value], i) => h_flex().gap(8).w_full()
        .child(div().id(`${key}-${i}-label`).w(w).flex_none().min_w(0).whitespace_normal().text_color(t.muted).child(label))
        .child(typeof value === "string"
          ? div().id(`${key}-${i}`).flex_1().min_w(0).whitespace_normal().child(value)
          : div().id(`${key}-${i}`).flex_1().min_w(0).flex().child(value))));
    };
    const title = (text) => div().text_size(11).text_color(t.muted).child(text.toUpperCase());
    const flows = (list, key) => v_flex().gap(4).children(list.map((f, i) => link(f.id, f.label, `${key}-${i}`)));
    const bottom = this.dock() === "bottom";
    const button = (id, icon, tip, action, on = false) => div().id(id).flex_none().size(24).rounded(4)
      .flex().items_center().justify_center().cursor_pointer()
      .text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected))
      .tooltip(tip).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); action(); cx.notify(); })
      .child(svg(`mods/bpmn-panel/icons/${icon}.svg`).size(14));

    return {
      title,
      type: div().min_w(0).truncate().text_size(11).text_color(t.muted).child(info.type.toUpperCase()),
      buttons: [
        button("panel-close", "close", "Close (Esc)", () => this.select(null)),
        button("panel-dock", bottom ? "dock-right" : "dock-bottom", bottom ? "Dock on the right (d)" : "Dock at the bottom (d)", () => this.toggleDock()),
        button("panel-attrs", "attributes", this.showAttrs ? "Hide attributes (a)" : `Show attributes (${info.attrs.length}) (a)`,
          () => { this.showAttrs = !this.showAttrs; }, this.showAttrs),
      ],
      name: info.name ? div().id("panel-name").min_w(0).whitespace_normal().text_size(15).font_semibold().child(info.name) : null,
      id: TextView.markdown(`panel-id-${info.id}`, escapeMarkdown(info.id)).selectable(true).text_size(12).text_color(t.muted),
      details: info.fields.length
        ? rows(info.fields.map((f, i) => [f.label, f.ref ? link(f.ref, f.value, `field-link-${i}`) : f.value]), "field")
        : null,
      documentation: info.documentation ? TextView.markdown(`doc-${info.id}`, info.documentation).text_size(13) : null,
      incoming: info.incoming.length ? flows(info.incoming, "in") : null,
      outgoing: info.outgoing.length ? flows(info.outgoing, "out") : null,
      extensions: info.extensions.length ? rows(info.extensions.map((x) => [x.label, x.value || x.kind]), "ext") : null,
      attrRows: this.showAttrs ? rows(info.attrs, "attr") : null,
    };
  }

  resizeHandle(axis, t) {
    const base = div().id("panel-resize").absolute().left(0).top(0);
    const sized = axis === "x" ? base.h_full().w(5).cursor_col_resize() : base.w_full().h(5).cursor_row_resize();
    return sized
      .hover((s) => s.bg(t.accent))
      .when(this.resizing?.axis === axis, (el) => el.bg(t.accent))
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation();
        this.resizing = axis === "x"
          ? { axis, start: e.position.x, size: this.panelWidth }
          : { axis, start: e.position.y, size: this.height() };
        cx.notify();
      });
  }

  sidePanel(info, t) {
    const p = this.parts(info, t, this.panelWidth * 0.4);
    const section = (title, body) => v_flex().gap(6).pt(12).mt(12).border_t(1).border_color(t.border).child(p.title(title)).child(body);
    const header = v_flex().gap(4).p(12).pb(10).border_b(1).border_color(t.border)
      .child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).child(p.type))
        .child(h_flex().gap(2).flex_none().children([...p.buttons].reverse())))
      .when(!!p.name, (el) => el.child(p.name)).child(p.id);
    let body = v_flex().p(12).pt(0).text_size(13).w_full().overflow_hidden();
    if (p.details) body = body.child(div().pt(12).child(p.details));
    if (p.documentation) body = body.child(section("Documentation", p.documentation));
    if (p.incoming) body = body.child(section(`Incoming (${info.incoming.length})`, p.incoming));
    if (p.outgoing) body = body.child(section(`Outgoing (${info.outgoing.length})`, p.outgoing));
    if (p.extensions) body = body.child(section("Extensions", p.extensions));
    if (p.attrRows) body = body.child(section("All attributes", p.attrRows));
    return v_flex().id("inspector").relative().w(this.panelWidth).flex_none().h_full().overflow_hidden()
      .bg(t.chrome).border_l(1).border_color(t.border)
      .child(header)
      .child(v_flex().id("inspector-body").flex_1().min_h(0).overflow_y_scrollbar().child(body))
      .child(this.resizeHandle("x", t));
  }

  // At the bottom, sections sit side by side: the diagram reads left to right,
  // so the panel takes height rather than width.
  bottomPanel(info, t) {
    const width = this.rootSize?.width ?? 800;
    // The name column gives way to the sections in a narrow viewer.
    const headerWidth = Math.round(Math.min(BOTTOM_HEADER_WIDTH, Math.max(140, width * 0.22)));
    const columns = [];
    const add = (title, ...bodies) => {
      const kids = bodies.filter(Boolean);
      if (kids.length) columns.push({ title, kids });
    };
    const count = 1 + [info.fields.length, info.documentation, info.incoming.length || info.outgoing.length, info.extensions.length, this.showAttrs].filter(Boolean).length;
    const p = this.parts(info, t, Math.max(60, ((width - headerWidth) / Math.max(1, count - 1)) * 0.4));
    add("Details", p.details);
    add("Documentation", p.documentation);
    const flowGroup = (label, list, el) => el && v_flex().gap(4).child(div().text_color(t.muted).child(`${label} (${list.length})`)).child(el);
    add("Connections", flowGroup("Incoming", info.incoming, p.incoming), flowGroup("Outgoing", info.outgoing, p.outgoing));
    add("Extensions", p.extensions);
    // Folded away by default, so it takes no width until asked for.
    add("Attributes", p.attrRows);

    const header = v_flex().id("inspector-header").w(headerWidth).flex_none().h_full().gap(4).p(12)
      .border_r(1).border_color(t.border).overflow_hidden()
      .child(p.type).when(!!p.name, (el) => el.child(p.name)).child(p.id);
    // Buttons get a column of their own on the far side, so text never runs under them.
    const tools = v_flex().id("inspector-tools").flex_none().h_full().gap(4).p(6).items_center()
      .border_l(1).border_color(t.border).children(p.buttons);
    const cols = columns.map((c, i) => v_flex().id(`inspector-col-${i}`).flex_1().min_w(0).h_full().overflow_y_scrollbar()
      .when(i < columns.length - 1, (el) => el.border_r(1).border_color(t.border))
      .child(v_flex().gap(8).p(12).w_full().overflow_hidden().child(p.title(c.title)).children(c.kids)));
    return h_flex().id("inspector").relative().w_full().h(this.height()).flex_none().overflow_hidden()
      .bg(t.chrome).border_t(1).border_color(t.border).text_size(13)
      .child(header)
      // Takes the spare width even with no sections, keeping the buttons at the far edge.
      .child(h_flex().flex_1().min_w(0).h_full().children(cols))
      .child(tools)
      .child(this.resizeHandle("y", t));
  }

  toolbar(t) {
    const btn = (id, label, action) => div().id(id).px(8).py(2).rounded(4).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { action(); cx.notify(); })
      .child(label);
    return h_flex().id("toolbar").absolute().top(8).right(8).gap(2).p(3).rounded(6)
      .bg(t.popover).border(1).border_color(t.border).text_size(12).text_color(t.foreground)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(div().px(6).text_color(t.muted).max_w(220).truncate().child(basename(this.file)))
      .when(!!this.error, (el) => el.child(div().px(6).text_color(t.blocked).max_w(220).truncate().child(this.error)))
      .child(btn("zoom-out", "−", () => this.zoomBy(0.8)))
      .child(div().w(44).text_center().text_color(t.muted).child(`${Math.round(this.cam.s * 100)}%`))
      .child(btn("zoom-in", "+", () => this.zoomBy(1.25)))
      .child(btn("fit", "Fit", () => this.fit()));
  }

  empty(t) {
    return v_flex().size_full().items_center().justify_center().gap(10).text_size(13)
      .child(div().text_color(t.muted).child("No diagram open"))
      .child(div().id("open").px(12).py(6).rounded(6).cursor_pointer().bg(t.solid).text_color(t.solid_foreground)
        .hover((s) => s.opacity(0.9))
        .on_click((_e, cx) => this.pick(cx))
        .child("Open .bpmn file…"));
  }

  problem(t) {
    return v_flex().size_full().items_center().justify_center().gap(6).p(20).text_size(13)
      .child(div().text_color(t.blocked).child(this.error))
      .child(div().text_color(t.muted).text_size(12).child(this.file))
      .child(div().id("retry").mt(6).px(10).py(4).rounded(6).cursor_pointer().border(1).border_color(t.border)
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.load(cx))
        .child("Try again"));
  }
}
