# Docs: more node features, and everything around the space

> This is the plan as approved. Guards, app limits and the background process came later; the design pages are current.

## Context

`docs/design/node-structure.md` covers how a space is stored. This step adds the features missing from it (enabled
flags, undo/redo, groups, comments, detection, logs), then designs what sits around a space: folders, analysis,
translation to scripts, running, and settings.

**Docs only.** No types, tables or app code change. `app/types/space.ts`, `app/constants/nodes.ts` and
`app/lib/db/schema.ts` will be behind the docs until the coding step; the node structure page will say so.

## Decisions

| Topic | Decision |
| --- | --- |
| Enabled space | Live: while rout is open, its script runs and its triggers are active. No separate Start |
| Disabled node | Cuts the flow there. Anything reachable only through it is left out. Same rule in stacks |
| Panic key | Stops every running flow, releases held keys, turns triggers off. Pressing it again turns triggers back on; flows start fresh |
| Settings from Macronaut | Panic key, blocked keys, window safety, click region, mouse and typing speed, input method |

## Pages

| Page | Content | Diagrams |
| --- | --- | --- |
| `design/node-structure.md` (update) | New fields and nodes | Class (existing, extended) |
| `design/undo-redo.md` (new) | Edit history | Class |
| `design/storage.md` (new) | Folders, spaces, logs, images, settings tables | ER |
| `design/pipeline.md` (new) | Analyzer, live problems, translators | Flowchart, class, before/after trim |
| `design/running.md` (new) | Space manager, script instances, panic key, logs | Sequence, state |
| `design/settings.md` (new) | Settings and defaults | None, a table |

Also: sidebar entries in `docs/.vitepress/config.ts`, links from `index.md`, and `project.md` updated (backends section
points to the new pages; answered open questions removed). This plan moves to `docs/plans/engine-and-library.md`.

Diagrams stay plain and small: few words per box, details in the text.

## 1. Node structure changes

- **`enabled`** on `Space` and on every canvas node and stack item. On a group or function box it applies to everything
  inside. A disabled function also disables its calls, which then cut their own flows.
- **`group`** node: `label`, `size`. A container like the function box, using the same `parentId`, but with no points,
  no handles and no effect on the script. Edges cross its border freely. Groups can hold any node, including function
  boxes and other groups. A function box can hold groups, but still no function box, even inside a group.
- **`comment`** node: `text`, `size`. No handles, never compiled.
- **Detection** nodes, each with `in`, and outputs `found` and `notFound`:

  | Kind | Fields |
  | --- | --- |
  | `detectImage` | `imageId`, `region?`, `tolerance` |
  | `detectText` | `text`, `region?`, `caseSensitive` |
  | `detectPixel` | `at`, `color`, `tolerance` |

  All share `waitTimeoutMS` (`-1` forever, `0` check once, above `0` keep checking) and `savePositionTo?` (a variable
  that receives where it was found). They are not stackable, having two outputs. They use `ScreenRange` for `region`.
  AHK has image and pixel search built in but no OCR, so the engine for `detectText` stays an open question.
- **Categories:** new `Detection` and `Notes` (`comment`); `group` joins `Groups`.

## 2. Undo and redo

History is a list of small changes, not copies of the whole graph:

- `Change`: `target` (node, edge or variable), `id`, `before`, `after`. Added means no `before`; removed means no `after`.
- `HistoryEntry`: `label`, `changes[]`. One user action is one entry.
- `History`: `undoStack`, `redoStack`, with `commit`, `undo`, `redo`.

This one shape covers adding, removing, editing, moving, wiring, stacking and breaking stacks. Moving several nodes is
one entry with one change per node, recorded when the drag ends. Deleting a node records its edges and children too.
Typing in a field merges into one entry. A new edit clears the redo stack.

Kept in memory per open space, up to 100 entries, and gone when the space closes. Pan, zoom and selection aren't
recorded. Undo saves and re-analyzes like any other edit.

## 3. Storage

- **`folders`**: `id`, `parentId?` (empty = top level), `name`, `position`. Any depth; a folder can't move into itself or
  its own subfolder. Deleting one moves its contents up a level, so it never deletes a space.
- **`spaces`** gains `folderId?`, `position`, `enabled`.
- **`space_logs`**: `id`, `spaceId`, `runId`, `level` (info, warning, error), `nodeId?`, `message`, `createdAt`.
  Deleted with its space. `nodeId` lets a log line jump to its node.
- **`images`**: `id`, `spaceId`, file name and size. The files sit in the app data folder, so graphs stay small.
- **`settings`**: exists already.

## 4. Pipeline

```
space graph -> analyzer -> program + problems -> translator -> script -> runner
```

- **Analyzer** (pure TypeScript, no platform knowledge). Used in two places: live in the editor (debounced, shows
  problems) and before every run or export (its program is translated). Same code, so the editor never disagrees with
  the export.
  1. Start from enabled triggers with no incoming edge.
  2. Follow edges, Go to targets and function calls. Stop at disabled nodes.
  3. Drop everything not reached, plus groups and comments.
  4. Flatten: stacks into steps, Go to into plain links, function boxes into callable parts.
- **Program**: `entries` (triggers), `steps` with their next step per output, `functions`, `variables`. Translators never
  see stacks, groups or wires.
- **Problem**: `severity`, `code`, `nodeId`, `message`. Errors block running and export; warnings don't.

  | Severity | Examples |
  | --- | --- |
  | Error | Missing required field, deleted variable or Go to target, recursive function, node the platform doesn't support |
  | Warning | Not reachable from any trigger, two triggers with the same keys, one sequence starting another (`g` and `gd`), forever loop with no wait, sending a blocked key, waiting `0` ms for a sequence |

  Nodes left out because of a disabled node are dimmed, not warned about: that was the user's choice.
- **Translator** (strategy): one interface, `supports(kind)` and `translate(program, settings)`, with
  `AhkTranslator` and `KarabinerTranslator`. The platform picks one. Karabiner is shown to prove the design fits, with a
  short list of supported kinds; building it stays out of scope.
- For AHK, each step can become one function that returns the next step, run by a small loop. That handles loops and Go to
  without nesting. Marked as proposed.

## 5. Running

- **`SpaceManager`** (Rust, since it must outlive page reloads) is the only thing that starts or stops scripts. It keeps
  one instance per space id, so a duplicate can't exist. It applies the difference between enabled spaces and running
  instances: start, stop, or restart after an edit.
- **`ScriptInstance`** (strategy, matching the translator): `AhkInstance` is one bundled AHK process per space.
  `KarabinerInstance` is a set of rules in Karabiner's config, not a process, so "one per space" means one rule set.
- **States:** stopped, starting, running, suspended (panic), failed. An edit with errors keeps the last working script
  running and shows the problem.
- **Clean stop:** ask the script to exit so its exit handler releases held keys, and force it only after a short
  timeout. AHK's exit handler doesn't run when a process is killed, so rout must release keys itself in that case.
- **Startup:** stop scripts left over from a crash before starting new ones.
- **Panic key:** the manager stops every instance and marks it suspended; pressing again starts the enabled spaces
  fresh. The key is also written into each script, so it works if rout hangs and in exported scripts.
- **Logs:** scripts report through stdout; the manager writes them to `space_logs` in batches. Starts, stops, fired
  triggers, warnings and errors are always logged. Every step is logged only with detailed logging on.

## 6. Settings

Global, with proposed defaults. Values marked M are Macronaut's documented defaults.

| Group | Settings |
| --- | --- |
| Safety | Panic key; blocked keys (never sent by scripts, as in Macronaut; your own typing isn't affected); window allow or deny list; pause while the target window isn't focused; click region |
| Mouse | Glide instead of jump (on, M), glide speed |
| Typing | Speed (10 chars/s, M), gap between keys (50 ms, M), key hold (60 ms, M) |
| Input | Input method. The driver-based method needs a separate install, so it is listed as later |
| Triggers | Longest gap between keys in a sequence such as `gd` (1000 ms, as in Neovim) |
| Logs | Days to keep, detailed logging |

- Macronaut's panic key is Esc. rout's scripts are always live, so Esc would fire all day: propose `<C-A-F12>`.
- Raw script nodes can send blocked keys and ignore the click region, since rout can't check their code. The page says
  so, and the analyzer warns when a script node is used with those settings on.
- Changing a setting that affects scripts re-translates and restarts the enabled spaces.

## Open questions to list in the docs

- A trigger fires while its flow is still running: ignore it, restart, or queue? (AHK ignores it by default.)
- Two enabled spaces using the same trigger: warn only, or refuse?
- Should enabled spaces start with Windows?
- Should window safety and click region be overridable per space?

## Verification

- `just docs-build` passes (it fails on dead links) and every Mermaid diagram parses, using the same temporary check
  script as before, removed afterwards.
- `just lint` passes. `git status` shows changes only under `docs/`.
- AHK claims on the pages link to the AHK docs. Anything unconfirmed, such as whether AHK releases held keys on exit, is
  worded as something to test.
- You: `just docs`, then read the new pages and check the diagrams in light and dark mode.
