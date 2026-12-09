# herdr-mod-bpmn-panel

A [Herdr](https://herdr.dev) mod for viewing BPMN 2.0 diagrams, with zoom, pan
and an inspector for each element's details.

![The viewer with a task selected](preview.png)

## Install

Copy `mods/bpmn-panel` into your Herdr home's `mods/` folder. Herdr loads it
without a restart:

```sh
git clone https://github.com/adbl/herdr-mod-bpmn-panel
cp -R herdr-mod-bpmn-panel/mods/bpmn-panel ~/.config/herdr-app/mods/
```

To update, `git pull` in the clone and copy the folder again.

## What it touches

The viewer reads the `.bpmn` file it shows and watches that file's folder for
saves; for a terminal on another machine it reads the file there. It makes no
network requests and runs no programs. The optional `bpmn-view` script (below)
runs `herdr-app` and `python3`.

## Open a diagram

- Cmd-click (Ctrl-click on Linux and Windows) a `.bpmn` path in a terminal.
  The diagram opens beside that terminal. On a layout you made yourself,
  Herdr adds the mod's link handler by itself; on one of Herdr's own layouts,
  duplicate the layout first.
- Run **BPMN: open diagram beside this pane** from the command palette.
- Run `bpmn-view` from a terminal inside Herdr (below).

In the viewer: drag or scroll to pan, pinch or Cmd/Ctrl+scroll to zoom,
double-click empty space or press `0` to fit. Click an element to see its
details, or double-click it to zoom in on it. Tab steps through elements, Esc
deselects, `a` shows all attributes, `d` moves the panel between the bottom and
the right, `i` hides it.

## `bpmn-view`

`mods/bpmn-panel/bpmn-view` opens a diagram from the command line. It's a shell
script for macOS and Linux and needs `python3`. Put it on your `PATH`, for
example by linking it into a folder that already is:

```sh
ln -s ~/.config/herdr-app/mods/bpmn-panel/bpmn-view ~/.local/bin/bpmn-view
```

```sh
bpmn-view process.bpmn                  # beside this terminal
bpmn-view --tab process.bpmn            # in a tab of its own
bpmn-view process.bpmn --select Task_1  # with that element selected and centred
```

It only works in a terminal inside Herdr.

### Letting coding agents use it

`bpmn-view --rule` prints a short instruction telling an agent how to show
you a diagram. It prints nothing outside Herdr, so it's safe to add to an
agent's start-up context everywhere. For Claude Code, add a `SessionStart`
hook to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "command -v bpmn-view >/dev/null && bpmn-view --rule; true"
          }
        ]
      }
    ]
  }
}
```

An agent that has just changed a diagram can then show you the change with
`bpmn-view <file> --select <id>`.

## License

MIT, see [LICENSE](LICENSE). The icons in `mods/bpmn-panel/icons` are from
[Lucide](https://lucide.dev), ISC License; its notice is in
`mods/bpmn-panel/icons/LICENSE-lucide.txt`.
