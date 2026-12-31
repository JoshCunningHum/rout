# rout: project overview

rout is a desktop app for building automations as a node graph. You place nodes, connect them, and rout
turns the graph into a script for an existing automation tool. **The script is the product; rout is the
visual wrapper around it.**

The first target is Windows, through AutoHotkey (AHK) v2. The structure should allow other platforms and
tools later, such as Karabiner on macOS.

Status: project setup and [design docs](./index.md). No features are built yet. Parts marked *Proposed* are starting
points, not decisions.

## Why

The starting point is [Macronaut](https://gtjevptje.github.io/Macronaut/), an open-source Windows macro
recorder with a node canvas. rout takes the same idea further, with features Macronaut doesn't plan to add.

Macronaut is licensed GPL-3.0-or-later. Use it as inspiration only: copying its code would put rout under
the same licence terms, which differ from its own.

rout itself is open source under GPL-2.0-or-later. AHK is GPL-2.0, and "or later" keeps it compatible with libraries under
Apache 2.0.

## Goals

| Area | Problem in Macronaut | What rout should do |
| --- | --- | --- |
| Output | Scripts are its own JSON files | Export a space as an `.ahk` that runs without rout, in a folder with [`routd`](./design/tools.md#exported-scripts) when it uses image or text detection |
| Triggers | Hotkeys and a Play button | Trigger nodes: keyboard, mouse and time. Others are in the [backlog](./backlog.md) |
| Variables | No global variables for things like a saved mouse position | Variables that any node in the space can read and write (positions, text, numbers, and so on) |
| Coordinate picker | Buggy; no full multi-monitor support | Picker that works across every screen |
| Window picker | A text box you type into | Pick from the running windows and processes |
| Organization | Limited | Folders and subfolders for spaces |
| Image and OCR testing | Trial and error by running the real script | Test a detection while editing it, without running the script |
| Node types | Too few | More built-in nodes, plus a raw script node for custom AHK v2 code |
| Long graphs | Very long chains of connections | Stack a sequence of nodes into one block |
| Reuse | None that we know of | Box nodes into a function with inputs and outputs, and call it elsewhere in the space |

The problems come from using Macronaut and from its website and README, not a full review of it.

## Terms

- **Space:** one canvas, compiled into one script. It holds nodes, connections and variables.
- **Flow:** a chain of connected nodes in a space, usually starting at a trigger. A space can have several.
- **Function:** a box of nodes with labelled inputs and outputs, reusable within its space.
- **Formula:** a value that is worked out when a node runs, such as `$laps + 1`.
- **Guard:** an If or Switch in front of a trigger that decides when it can fire, such as only in one app.
- **Group:** a box that only tidies the canvas.
- **Stack:** one-input, one-output nodes drawn as a single block to avoid long chains.

## How it works

```
editor (Vue Flow)  ->  space graph  ->  backend  ->  script  ->  run or export
                       (neutral)        (AHK v2)     (.ahk)
```

1. The **editor** produces a graph for the space: nodes, connections and variables.
2. The **graph** is platform-neutral. It says "click here", not how AHK writes a click.
3. A **backend** compiles the graph into a script for one tool.
4. rout **runs** that script through its background process, or **exports** it.

Running and exporting use the same compiled script, so what you test is what you ship.

### Backends

A backend is a translator, which writes the script, and an instance, which runs it. See
[Pipeline](./design/pipeline.md) and [Running](./design/running.md).

Backends won't be equal. Karabiner remaps input through configuration, so it could cover hotkeys and key
sequences but not image search or OCR. Raw script nodes belong to a single backend by nature.

### AutoHotkey v2 backend

rout bundles a known AHK v2 version, so users don't install it themselves. AHK features to build on, all from
its [documentation](https://www.autohotkey.com/docs/v2/Scripts.htm):

- `/Validate` loads a script without running it, and the exit code says whether it loaded.
- `/ErrorStdOut` sends load-time syntax errors to stderr instead of a dialog.
- `FileAppend` with `*` writes to stdout. A test run can use this to report the current node, so the editor can
  highlight it. Exported scripts leave the reporting out.

### Storage

A local SQLite database, accessed through Drizzle, holds spaces, folders, logs and settings. Each space's graph is stored as
versioned JSON, so older spaces can be migrated. See [Storage](./design/storage.md).

## Stack

| Part | Choice |
| --- | --- |
| Desktop shell | Tauri v2 (Rust) |
| Background process | `routd`, a small Rust program that runs the scripts |
| [Tools](./design/tools.md) | Finding images and text, through `routd`'s commands |
| UI | Nuxt 4 as a static SPA, Nuxt UI, Tailwind CSS |
| Node editor | Vue Flow v2 (`@xyflow/vue`) |
| Database | SQLite through `tauri-plugin-sql`, with Drizzle ORM |
| Helpers | VueUse, auto-animate |
| Checks | ESLint, vue-tsc, Vitest |
| Tooling | bun, just |

The conventions follow the `workshop-downloader` project.

Development happens on macOS, but AHK only runs on Windows. Compiling a graph should therefore stay pure
TypeScript that can be tested anywhere, while pickers, detection and running need a Windows machine.

## Open questions

- **Finding images and text:** [built](./design/detection.md#speed) and measured on a Mac, not tested on Windows yet.
- **Licence check:** before the first release, check what bundling AHK requires and that every dependency's licence fits.

## Not in scope for now

The [backlog](./backlog.md) lists what comes later.

- Backends other than AHK v2
- Running automations on macOS or Linux
- Editing an existing `.ahk` file as a graph
