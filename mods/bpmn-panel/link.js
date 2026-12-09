import { run } from "herdr";

const isAbsolute = (p) => p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p);

/** Opens a Cmd/Ctrl-clicked .bpmn path in a viewer beside the terminal it was clicked in. */
export function handleLink({ link, source }) {
  if (link.kind !== "file") return "pass";

  let file = link.path;
  let on = null;
  // Herdr only resolves local paths; for another machine's terminal, resolve against its folder.
  if (!file && source.machine) {
    const raw = link.raw.replace(/^file:\/\/[^/]*/, "").replace(/:\d+(:\d+)?$/, "");
    if (isAbsolute(raw)) file = raw;
    else if (source.cwd) file = `${source.cwd.replace(/\/$/, "")}/${raw.replace(/^\.\//, "")}`;
    on = source.machine;
  }
  if (!file) return "pass";

  const props = on ? { file, on } : { file };
  // A terminal shown outside a tab has no pane to split beside.
  if (source.pane) run("pane.split", { pane: source.pane, direction: "right", mod: "bpmn-panel", props });
  else run("tab.new", { name: file.replace(/^.*[\\/]/, ""), mod: "bpmn-panel", props });
  return "handled";
}
