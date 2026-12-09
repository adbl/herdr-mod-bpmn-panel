# BPMN panel

A pane that draws a BPMN 2.0 diagram from its `.bpmn` file, in the theme's
colors, which you can pan and zoom like a map. Clicking an element outlines it,
highlights its flows and opens an inspector with its type, name, id, Camunda
details, documentation and connections. Cmd-clicking a `.bpmn` path in a
terminal, or running `bpmn-view <file>`, opens it beside that terminal.

![BPMN panel](preview.png)

## What you see

- **Canvas**, the whole pane on the theme's `background`. The diagram is drawn
  from the file's first `BPMNDiagram` at the positions the file gives:
  - pools and lanes as boxes with their names stacked letter by letter down the
    left strip; groups dashed; expanded subprocesses as large rounded boxes;
  - tasks as rounded boxes (`surface` fill, `foreground` line) with the name
    wrapped and centred, a type icon top left (user, service, script, send,
    receive, business rule) and markers bottom centre (loop,
    parallel or sequential multi-instance, collapsed subprocess `+`); call
    activities have a thick border;
  - events as circles: start thin, intermediate double, end thick; markers for
    message, timer, error, escalation, signal, conditional, compensation,
    cancel, terminate and link, filled on throw events; non-interrupting boundary
    events dashed;
  - gateways as diamonds marked × (exclusive), + (parallel), ✳ (complex),
    ○ (inclusive) or a pentagon in a circle (event-based); data stores as cylinders,
    data objects as folded pages, text annotations as an open bracket;
  - sequence flows as lines with filled arrowheads, default flows with a slash,
    message flows dashed, associations dotted;
  - names of events, gateways, data and flows at the file's label positions.
  Lines scale with zoom between 1 and 3 px. Text is hidden below about 18%,
  when an 11 px label would be under 2 px.
- **Toolbar**, floating 8 px from the top right: file name (`muted`, at most
  220 px), any reload error in `blocked`, then `−`, the zoom as a percentage,
  `+` and `Fit`, on `popover` with a `border` outline, 12 px text.
- **Inspector**, shown while something is selected, on `chrome`:
  - **at the bottom** (default): 15% of the viewer's height at first, at least
    110 px. A header column (220 px, down to 140 px in narrow panes) with the
    type in small caps, the name in 15 px semibold and the id as selectable
    text. Then one column per section, sharing the width: Details (Camunda
    implementation, topic, class, expression, form key, assignee, timers,
    multi-instance, conditions; references as links), Documentation (Markdown),
    Connections (incoming and outgoing flows as links), Extensions (Camunda
    properties, input/output and listeners) and, when asked for, Attributes
    (every XML attribute). Empty sections are left out. Each column scrolls on
    its own. A 32 px strip on the far right holds three 24 px icon buttons:
    close, dock right, show/hide attributes (highlighted while shown).
  - **on the right**: 20% of the viewer's width at first, at least 220 px, at
    most 600 px. The header has the type, the three buttons in a row, then name
    and id; the sections follow stacked with rule lines between them.
  - Labels and values wrap; nothing is cut short. Label columns fit their
    longest label, up to 40% of the column.
- **Empty state**, when the pane has no file: "No diagram open" and an
  **Open .bpmn file…** button on `solid`, which opens the system's file picker.

## How it behaves

- Drag or scroll pans. Pinch or Cmd/Ctrl+scroll zooms around the pointer, 5% to
  800%. Double-click on empty space, or `0`, fits the diagram (at most 150%,
  40 px padding). `=`/`+` and `-` zoom, arrows pan, `r` reloads, `o` opens
  another file.
- A click that moves less than 4 px selects what's under it. Events and
  gateways are hit by their circle or diamond, flows within 6 px of their line,
  labels by their box; flow elements win over the pools and lanes they sit in.
  Clicking the selection again, `Esc` or empty space deselects and closes the
  inspector.
- The selected element gets an `accent` outline; a selected flow is drawn
  thicker in `accent`; the element's incoming and outgoing flows are drawn in
  translucent `accent`.
- Double-clicking an element selects it and centres it at 100%, or smaller if
  that's what it takes to show it whole above or beside the inspector.
- Selecting something that is off screen, or that the inspector would cover,
  pans just far enough to show it with a 24 px margin. Links in the inspector
  select their element the same way. `Tab` / `Shift+Tab` step through
  elements.
- `a` shows or hides attributes, `d` moves the inspector between the bottom
  and the right, `i` hides it. The dock and any size you drag the inspector's
  edge to are kept for every viewer.
- The file is watched: saving it redraws the diagram in place, keeping the zoom
  and selection. A file that fails to parse keeps the last good drawing and
  shows the error in the toolbar.
- Cmd-click (Ctrl-click) a `.bpmn` path in a terminal: it opens in a pane split
  to the right of that terminal.
- `bpmn-view <file>` does the same from a shell; `--tab` opens it in a new tab
  named after the file; `--select <id>` opens with that element selected and
  centred at 80% or more, or smaller if it doesn't fit.

## Built from

- One mod, `mods/bpmn-panel`, `place: "none"`, `focusable: true`, opened as a pane
  with `pane.split {direction: "right", mod: "bpmn-panel", props: {file, select?}}`
  or `tab.new {mod: "bpmn-panel", props}`. Props: `file` (absolute path), `select`
  (an element id), `on` (the machine to read the file on; set by `link.js` for
  remote terminals). The pane header shows "BPMN": `render` renames each unnamed
  `bpmn-panel` pane from `panes()` with `pane.rename`.
- `xml.js`: a small XML parser keeping each element's name, attributes, text
  and children. `model.js`: shapes and edges from `BPMNShape`/`BPMNEdge` joined
  to their semantic elements, with kinds, event definitions, markers, labels
  and the diagram's bounds, drawn in layers (pools, lanes, groups, expanded
  subprocesses, the rest, boundary events). `draw.js`: absolutely positioned
  `div`s for boxes and `window.paint_path` with `PathBuilder` for lines,
  arrowheads, icons and markers. `hit.js`: hit testing. `inspect.js`: the
  inspector's content.
- `main.js` keeps a camera `{s, tx, ty}`; screen = diagram × s + t. Reads
  `props()`, `theme()`, `settings().zoom` (event positions are window px), and
  `shared`/`setShared` for `bpmn-panel.panelDock`, `bpmn-panel.panelWidth`,
  `bpmn-panel.panelHeight`. Uses `readTextFile`, `watchFolder` on the file's folder,
  `pickFiles`, `nextCommand` for the mod commands (`fit`, `zoom_in`,
  `zoom_out`, `reload`, `open`, `select_next`, `select_prev`, `reset_panel`,
  `toggle_dock`, `focus`), `TextView.markdown` for documentation and the
  selectable id, `on_window_mouse_move`/`on_window_mouse_up` for panning and
  resizing past the pane's edge.
- `link.js` + `link_handlers: [{kind: "file", pattern: "(?i)\\.bpmn$"}]`:
  `handleLink` splits beside `source.pane`, or opens a tab when there is none.
  For a remote terminal it resolves the path against `source.cwd` and reads it
  on `source.machine`.
- `bpmn-view`: a POSIX `sh` script. It finds its own pane by looking up
  `$HC_TERMINAL_ID` in `herdr-app ls` (searching sub-agents too, using their
  parent's pane), falls back to `herdr-app status`'s focused pane, and runs
  `herdr-app do pane.split` or `tab.new` with JSON built by `python3`.
  `--rule` prints a short instruction for coding agents, only when
  `HC_TERMINAL_ID` is set.
- Palette entries in `mod.json` for opening a diagram and for each mod command.
- `icons/`: Lucide `x`, `panel-right`, `panel-bottom` and `braces`, drawn with
  `svg()` in the text color. Lucide is ISC-licensed; keep
  `icons/LICENSE-lucide.txt` next to them.

## Watch out

- Pane props arrive through `props()` from `herdr`, not `init`'s argument.
- A mod pane's header shows the mod's folder name, not `mod.json`'s `title`,
  unless the pane is named. Renaming a viewer back to "" gets it "BPMN" again.
- Event positions and `on_size_change` sizes are window px: divide by
  `settings().zoom` before mixing them with diagram coordinates.
- Camunda puts external-task topics on `messageEventDefinition` for message
  events; read Camunda attributes from event definitions too.
- Label bounds are separate from shape bounds; events and gateways have their
  names outside the shape.
- Hundreds of labels re-layout on every pan frame: hiding text when it's
  unreadable keeps big diagrams smooth.
- The inspector shrinks the canvas: keep the selection visible on resize, and
  account for a panel about to open when centring an element.
- A row with no sections still needs a filler that takes the spare width, or
  the button column drifts next to the header.
- `<mod>.<command>` only reaches viewers on screen.
- Only the first diagram in a file is drawn; collapsed subprocesses can't be
  opened; there is no editing.
- `bpmn-view` needs `python3` and works only in a terminal inside Herdr; it
  doesn't run on Windows.

## Done when

- `herdr-app check mods/bpmn-panel` passes, and `node --test` passes on the fixture.
- Opening `test/fixtures/order.bpmn` shows the pool with two lanes, a message
  start event, a user task with a non-interrupting timer, a gateway with `yes`
  and `no` flows, a multi-instance call activity (thick border), a service task writing to a data
  store and an annotation, all in the theme's colors.
- Clicking **Ship parcel** outlines it, highlights its flows and shows Details
  with `external` and `ship-parcel`, Documentation, Connections and an
  Extensions row `carrier any`; clicking it again closes the inspector.
- Double-clicking a task zooms to 100% centred on it; double-clicking empty
  space fits the diagram.
- `d` moves the inspector to the right and back; dragging its edge resizes it,
  and a new viewer opens at that size.
- Saving the file redraws it; Cmd-clicking a `.bpmn` path opens it beside the
  terminal; `bpmn-view --select ship test/fixtures/order.bpmn` opens with Ship
  parcel selected.
