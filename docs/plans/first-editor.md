# First editor: canvas, spaces sidebar, node details

> All steps are built. Next: the user tries it, see "Verification". The design pages in `docs/design/` are the source of
> truth. Where they and the code disagree, the docs win.

::: warning UI only
This plan is the interface and the node canvas, plus saving what you draw. Don't build anything that runs or checks a
space: no analyzer, problems list, translator, script, `routd`, tools, or screenshots. Fields accept any
text. Added later on request: conditions are checked for mistakes while typing.
:::

## Context

rout is a desktop app where you build automations as nodes, and it turns them into an AutoHotkey script. The design is
written, but the app is still the Nuxt starter page. This plan builds the first version to try by hand. Its purpose is to
judge **how it feels**: adding, wiring, changing and deleting nodes, quickly, with the mouse and keyboard.

**What the user asked for**

- Left sidebar with folders and spaces, collapsible, like Nuxt UI's dashboard template
- The space's canvas in the middle
- Right sidebar to view and edit the selected node, which can be detached into its own window, like VS Code's terminal
- UX inspired by app.eraser.io: free-form, start anywhere, pan away and start something new. That is about feel, not looks
- Looks like a modern node automation tool. Noir theme with a white accent, since colors belong to the node types
- No dialogs for complex nodes yet

**Answers given while planning**

| Question | Answer |
| --- | --- |
| Which nodes | The "First" list, see step 3 |
| Saving | The real database, with browser storage under `just web` |
| Wires | They only start from a node's input or output points. Dropping one on empty canvas opens the add menu, and the new node is wired to it. Green and red ones come from outputs that say whether it worked |
| Menus | Rows touch each other and the edges, with only a line between groups. Set once in `app/app.config.ts` |
| Layout | Free-form. No automatic layout, no forced direction |

Inputs sit on the left of a node and outputs on the right, as in the docs' drawings. That is only where the points are, not
a rule for where nodes go.

## Where things stand

**Read first:** `docs/project.md`, `docs/design/node-structure.md`, `actions.md`, `conditions.md` (Editing), `undo-redo.md`,
`storage.md` (Folders).

| Have | Where |
| --- | --- |
| Stack: Nuxt 4 SPA, Nuxt UI 4.13, Tailwind 4, Tauri 2, Vue Flow 2.1 (`@xyflow/vue`), VueUse, auto-animate, Drizzle | `package.json` |
| Commands: `just up` (app), `just web` (browser, no database), `just lint`, `typecheck`, `test`, `db-generate <name>` | `justfile` |
| Database opening, migrations, `useDb()`, `db()` | `app/plugins/db.client.ts`, `app/lib/db/*`, `app/composables/use-db.ts` |
| Tables `settings` and `spaces` | `app/lib/db/schema.ts`, `drizzle/` |
| Graph types and node constants, **older than the docs** | `app/types/space.ts`, `app/constants/nodes.ts` |
| Starter page, to be replaced | `app/app.vue`, `app/pages/index.vue`, `app/components/*` |
| The user's own dashboard layouts, to copy the pattern from | `~/dev/workshop-downloader/app/layouts/default.vue`, `app/components/sidebar/index.vue` |

**Good to know**

- Vue Flow must be v2 (`@xyflow/vue`). Examples for `@vue-flow/core` are v1 and don't apply. The installed types,
  `node_modules/@xyflow/vue/dist/index.d.ts`, are the reliable reference.
- ESLint rejects palette classes such as `text-blue-500`. Use Nuxt UI's semantic colors and the CSS variables from step 1.
- Migrations are applied by the app at start, not by `drizzle-kit migrate`.
- `main` has no commits, so deleted files can't be recovered. Commit only when the user asks.
- In Claude's sandbox, browsers can't start and Rust crates can't download. The user runs `just up` and judges the feel.
  bun may need `BUN_TMPDIR=$TMPDIR` and `BUN_INSTALL_CACHE_DIR=$TMPDIR/buncache`.

## Steps

### 1. Shell and noir theme

- Move the starter components and page to `.scaffold-backup/nuxt-starter/` (already gitignored).
- `app.vue` becomes `UApp` + `NuxtLayout` + `NuxtPage`. Title: rout.
- Dark only for now: `colorMode: { preference: 'dark' }`, no toggle.
- `app.config.ts`: `neutral: 'neutral'`. In `main.css`, drop the green scale and set `--ui-primary` to white, with a near
  black background and thin borders.
- Add one CSS variable per node category (`--node-trigger`, `--node-mouse`, …), with muted but distinct colors.
- `tauri.conf.json`: window 1440 × 900, minimum 960 × 600.

### 2. Data

- Update `app/types/space.ts` and `app/constants/nodes.ts` to the docs, for the nodes in step 3 only: `label?`, `enabled`,
  `pressKeys`, `focusWindow`, `log`, detection, `comment`, `switch`, `if` with `branches`, 5 mouse buttons, `motion`. Remove
  the `stack` node.
- Formula fields use the docs' `Value`, plus `{ kind: 'draft', text }`. Every formula is saved as a draft for now, until
  there is a parser. A condition row is `left`, `operator`, `right`.
- Schema: `folders`, and `folder_id`, `position`, `enabled` on `spaces`, as in `storage.md`. Create it with
  `just db-generate add_folders`.
- `app/lib/spaces/`: one `SpaceStore` interface (list, create, rename, move, delete, load and save a graph) with two
  versions, SQLite and `localStorage`. `useDb().ready` picks. Deleting a folder moves its contents up a level.

### 3. Node registry

`app/lib/nodes/registry.ts` is the single place that describes each kind, so adding a node later means adding one entry:
`label`, `icon`, `category`, `defaults()`, `inputs`, `outputs(node)`, `summary(node)` and `fields`.

| Category | Kinds |
| --- | --- |
| Triggers | `triggerKey`, `triggerMouse` |
| Mouse | `click`, `drag`, `moveMouse`, `scroll` |
| Keyboard | `pressKeys`, `typeText` |
| Detection | `detectImage`, `detectPixel`, `detectText` |
| Flow | `wait`, `if`, `switch`, `loop`, `goTo`, `end` |
| Data | `setVariable`, `log` |
| Windows, System, Script | `focusWindow`, `focusScreen`, `openProgram`, `runCommand`, `script` |
| Notes | `comment` |

`fields` lists simple inputs: text, number, choice, switch, keys, formula, variable, node, branches. The details panel is
drawn from it, so no node needs a panel of its own.

**Not now:** time trigger, screenshots, the condition editor with groups, and Next or Later
actions.

### 4. Editing core

`app/composables/use-space-editor.ts` owns the open graph, and every change goes through it.

- `commit(label, changes)` records undo entries as described in `undo-redo.md`: one user action is one entry, a drag is
  recorded when it ends, typing in a field becomes one entry, 100 entries at most.
- Operations: add, remove, update, move, connect, disconnect, duplicate, paste, toggle enabled.
- An output holds one wire, so connecting it again replaces the old one, in the same undo entry. An input accepts many.
  Wires only go from an output to an input.
- Removing a branch or a node removes its wires. A Go to pointing at a removed node loses its target.
- Autosave 500 ms after the last change, and before switching space or closing.

Keep this part free of Vue Flow, so it can be tested without a browser.

### 5. Canvas

`app/components/canvas/`: `SpaceCanvas.vue`, `CanvasNode.vue`, `CommentNode.vue`, `AddMenu.vue`, `CanvasToolbar.vue`.

- One `CanvasNode` draws every kind from the registry, following "What a node shows": icon and category color, title, one
  line of summary, and named outputs. A disabled node is dimmed.
- Points are easy to hit: a larger invisible area around a small dot, and a generous snapping distance.
- Dot grid background, minimap, and zoom controls. A space opens with everything in view.
- Nodes move freely, without snapping. Hold Alt while dragging to duplicate.
- An empty space shows one hint: "Double-click anywhere to add a node".

**Mouse and trackpad**

| Gesture | Result |
| --- | --- |
| Double-click the canvas, or inside a group | Add menu, at that spot. In a group, the new node joins it |
| Drag on the canvas | Select with a box. With several nodes in it, a menu offers to group them or make them a function |
| Drop a node on a group | Add it to the group |
| Space + drag, middle drag, or two fingers | Pan |
| Pinch, or Ctrl/Cmd + wheel | Zoom at the cursor |
| Drag from an output to an input, or the reverse | Wire |
| Drag on the canvas while picking a Go to's target | Pan |
| Drop a wire on a function's border | Add a point there, already wired |
| Drag or double-click the name of a point | Move it along the border, or rename it |
| Drag a wire | Reconnect. The end nearest to the mouse stays, the other one moves. Dropping it on the canvas cancels. A right-click there while dragging opens the add menu, and the new node takes the place of the end that moves |
| Double-click a node | Open its form beside it, on the first field |
| Double-click a node's name | Rename it in place |
| Right-click | Menu for the canvas, node or wire |

**Keyboard** (`defineShortcuts`; ignored while typing in a field)

| Keys | Result |
| --- | --- |
| `N` or `/` | Add menu at the cursor |
| `Delete`, `Backspace` | Delete the selection |
| `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` | Undo, redo |
| `Ctrl/Cmd+C`, `X`, `V`, `D` | Copy, cut, paste at the cursor, duplicate |
| `Ctrl/Cmd+A`, `Esc` | Select all, clear the selection |
| Arrows, `Shift`+arrows | Nudge by one grid step, or five |
| `F2` | Rename the node in place |
| `E` | Turn the selection on or off |
| `Shift+1`, `Shift+2`, `Ctrl/Cmd+0` | Fit everything, fit the selection, 100% |
| `Ctrl/Cmd+B` | Toggle the sidebar |
| `?` | List the shortcuts |

- The add menu is a searchable list grouped by category. Arrows and Enter pick, and the last used nodes come first. The new
  node is selected, ready to edit.
- Copy and paste use the browser's `copy` and `paste` events, which need no clipboard permission. Pasted nodes get new ids
  and keep the wires between them.

### 6. Left sidebar

`app/layouts/default.vue` with `UDashboardGroup`, and `app/components/sidebar/` with `UDashboardSidebar`, `collapsible` and
`resizable`.

- `UTree` of folders and spaces. The open space is highlighted, and folders remember whether they are open.
- Create, rename in place, delete with a confirmation, and drag onto a folder to move. The same actions are in a
  right-click menu.
- `UDashboardSearch` to jump to a space.
- Collapsed, it shows icons only. Route: `/spaces/[id]`. `/` opens the last used space, or creates the first one.

### 7. Right sidebar and its own window

> Replaced: there is no right sidebar anymore. A node's form floats beside it (`CanvasNodeForm.vue`), each node can have
> its own window (`use-details-windows.ts`), and variables are behind a button in the canvas toolbar.

- `app/components/details/NodeDetails.vue` draws the `fields` of the selected node, with its title and on/off switch.
- Nothing selected: the space's name and its variables (add, rename, type, initial value, delete). Several selected: the
  count, and buttons to delete, duplicate and toggle.
- Changes show on the canvas while typing.
- **Detach** opens the same component in another window at `/details`, and the sidebar closes. Closing that window, or
  pressing "Attach", brings it back.
- The main window stays the only owner of the graph. The other window receives the selected node and sends back edits:
  - Hide this behind a small `useDetailsLink()`: Tauri events in the app, `BroadcastChannel` under `just web`.
  - `/details` uses a bare layout, and `db.client.ts` skips it, so only one window migrates and saves.
  - Undo in either window goes to the main one. Closing the main window closes both.
- `src-tauri/capabilities/default.json`: add the window's label, and permission to create, focus and close it
  (`core:webview:allow-create-webview-window`, `core:window:allow-set-focus`, `core:window:allow-close`).

### 8. Tests and docs

- Vitest for the parts without UI: undo and redo, connecting rules, copy and paste ids, outputs of If and Switch, and
  deleting a folder.
- Docs: update the "Ahead of the code" note, and say in "What a node shows" that simple nodes are edited in the details
  panel, while dialogs are for the complex ones later.

## Build order

Steps 1 to 5 give a canvas worth trying, using one space. **Stop there and let the user try it** before steps 6 and 7,
since feedback on the feel may change them. Step 8 grows along the way.

## Verification

- `just lint`, `just typecheck` and `just test` pass, and `just db-check` finds no conflicts.
- The user tries it with `just web`, then `just up`:
  1. Double-click, add a key trigger, a click and a wait, and wire them. Do the same using only the keyboard to add.
  2. Pan far away, and start a second flow there.
  3. Add an If, add and remove branches, and check that the other wires stay connected.
  4. Delete, undo, redo, duplicate, copy and paste a group of nodes.
  5. Restart the app. Everything is where it was.
  6. Detach the details window, edit a node there, and see the canvas change.
- Say plainly which of these Claude couldn't check itself.

## To decide after trying it

- Should a node dropped onto a wire insert itself into it?
- Should points be allowed on any side of a node?
