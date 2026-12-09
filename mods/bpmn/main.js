import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, settings, props, readTextFile, watchFolder, pickFiles, nextCommand, checking } from "herdr";
import { parseXml } from "./xml.js";
import { buildModel } from "./model.js";
import { drawDiagram } from "./draw.js";

const MIN_SCALE = 0.05;
const MAX_SCALE = 8;
const FIT_PAD = 40;

const dirname = (p) => p.replace(/[\\/][^\\/]*$/, "") || "/";
const basename = (p) => p.replace(/^.*[\\/]/, "");

export default class BpmnViewer extends View {
  init(_props, cx) {
    this.file = props()?.file ?? null;
    this.machine = props()?.on ?? null;
    this.model = null;
    this.error = null;
    this.cam = null;
    this.size = null;
    this.drag = null;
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
        if (!this.cam) this.fit();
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
      this.fit();
      this.drag = null;
    } else if (this.cam) {
      this.drag = { x: e.position.x, y: e.position.y, tx: this.cam.tx, ty: this.cam.ty };
    }
    cx.notify();
  }

  onWindowMove(e, cx) {
    if (!this.drag) return;
    if (e.pressed_button !== "left") {
      this.drag = null;
      cx.notify();
      return;
    }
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
      default: return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  // ---- view

  render() {
    const t = theme();
    const root = div().id("root").relative().size_full().overflow_hidden().bg(t.background).text_color(t.foreground)
      .track_focus(this.focus)
      .on_size_change((size, cx) => {
        const first = !this.size;
        this.size = size;
        if (first || !this.cam) this.fit();
        cx.notify();
      });

    if (!this.file) return root.child(this.empty(t));
    if (this.error && !this.model?.shapes?.length) return root.child(this.problem(t));
    if (!this.model || !this.cam || !this.size) return root;

    return root
      .when(!!this.drag, (el) => el.cursor_grabbing())
      .on_scroll_wheel((e, cx) => this.onWheel(e, cx))
      .on_pinch((e, cx) => this.onPinch(e, cx))
      .on_mouse_down("left", (e, cx) => this.onMouseDown(e, cx))
      .on_window_mouse_move((e, cx) => this.onWindowMove(e, cx))
      .on_window_mouse_up("left", (_e, cx) => {
        if (this.drag) { this.drag = null; cx.notify(); }
      })
      .on_key_down((e, cx) => this.onKey(e, cx))
      .children(drawDiagram(this.model, this.cam, this.size, t))
      .child(this.toolbar(t));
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
