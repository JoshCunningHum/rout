# Node structure

What a space looks like in the database. See also [Storage](./storage.md) for the tables around it and
[Pipeline](./pipeline.md) for how it becomes a script.

The types are in `app/types/space.ts`, the shared constants in `app/constants/nodes.ts` and the table in
`app/lib/db/schema.ts`.

::: warning Ahead of the code
`enabled`, groups, comments, detection, `onlyIn`, node labels, [conditions](./conditions.md) with branches, 
[formulas](./values.md) and most [actions](./actions.md) are designed here but not in the code yet.
:::

## Space

A space is one canvas and becomes one script. Its variables work like globals in an AHK process: every node and
function in the space can use them, and other spaces can't.

```mermaid
classDiagram
  direction LR
  class Space {
    id
    name
    enabled
    createdAt
    updatedAt
  }
  class SpaceGraph {
    version
    onlyIn: WindowMatch[]
    overrides
  }
  class WindowMatch {
    title?
    exe?
    class?
  }
  class Variable {
    id
    name
    type
    initial
  }
  class CanvasNode {
    <<abstract>>
    id
    kind
    label?
    enabled
    position
    parentId?
  }
  class Edge {
    id
    source
    sourceHandle
    target
    targetHandle
    stacked?
  }
  Space *-- SpaceGraph
  SpaceGraph *-- "*" WindowMatch
  SpaceGraph *-- "*" Variable
  SpaceGraph *-- "*" CanvasNode
  SpaceGraph *-- "*" Edge
  Edge --> "2" CanvasNode
```

`onlyIn` limits the whole space to certain apps: its triggers only fire while one of those windows is active. An empty
list means everywhere, and [Windows and screens](./windows-and-screens.md#finding-a-window) explains
the matching. For a single trigger, use a [guard](#guards) instead. When both are set, both must pass.

`overrides` holds the space's own version of [some settings](./settings.md#per-space).

`enabled` works at both levels:

- **Space:** an enabled space is live: its script runs and its triggers are active. See [Running](./running.md).
- **Node:** a disabled node cuts the flow there, and anything reachable only through it is left out of the script. Disabling a group or a function box disables everything inside it, and calls to a disabled
  function count as disabled too.

An output has at most one edge. An input accepts many, which is how a loop's body returns to its loop.

## Nodes

```mermaid
classDiagram
  class CanvasNode {
    <<abstract>>
  }
  class Trigger {
    <<abstract>>
    waitTimeoutMS
  }
  class TriggerKey {
    keys: string
  }
  class TriggerMouse {
    button
    modifiers
    range?: ScreenRange
    insideRange
  }
  class TriggerTime {
    schedule
  }
  class ScreenRange {
    origin
    minX
    maxX
    minY
    maxY
  }
  class Action {
    <<abstract>>
    id
    kind
  }
  class Detection {
    <<abstract>>
    waitTimeoutMS
    savePositionTo?
  }
  class If {
    branches: Branch[]
  }
  class Switch {
    value
    cases: Case[]
  }
  class Loop {
    repeat
  }
  class GoTo {
    target?
  }
  class Group {
    size
  }
  class Comment {
    text
    size
  }
  class FunctionBox {
    name
    size
    points: FunctionPoint[]
  }
  class FunctionPoint {
    id
    label
    direction: in | out
    offset: 0-100 %
  }
  class FunctionCall {
    functionId
  }
  CanvasNode <|-- Trigger
  Trigger <|-- TriggerKey
  Trigger <|-- TriggerMouse
  Trigger <|-- TriggerTime
  TriggerMouse *-- "0..1" ScreenRange
  CanvasNode <|-- Action
  CanvasNode <|-- Detection
  Detection <|-- DetectImage
  Detection <|-- DetectText
  Detection <|-- DetectPixel
  CanvasNode <|-- If
  CanvasNode <|-- Switch
  CanvasNode <|-- Loop
  CanvasNode <|-- End
  CanvasNode <|-- GoTo
  CanvasNode <|-- Group
  CanvasNode <|-- Comment
  CanvasNode <|-- FunctionBox
  CanvasNode <|-- FunctionCall
  FunctionBox *-- "*" FunctionPoint
  FunctionCall --> FunctionBox : functionId
  CanvasNode --> FunctionBox : parentId
  CanvasNode --> Group : parentId
  GoTo --> CanvasNode : target
```

| Kind | Inputs | Outputs | Stackable | Fields |
| --- | --- | --- | --- | --- |
| `triggerKey` | `in` (optional) | `out` | no | `keys`, `waitTimeoutMS` |
| `triggerMouse` | `in` (optional) | `out` | no | `button`, `modifiers`, `range?`, `insideRange`, `waitTimeoutMS` |
| `triggerTime` | `in` (optional) | `out` | no | `schedule`, `waitTimeoutMS` |
| [Actions](./actions.md) | `in` | `out`, and `failed` if they can fail | without `failed` | [listed here](./actions.md) |
| `detectImage` | `in` | `found`, `notFound` | no | `screenshotId`, `target`, `region?`, `tolerance` |
| `detectText` | `in` | `found`, `notFound` | no | `screenshotId?`, `target?`, `text?`, `region?`, `matchCase`, `saveTextTo?` |
| `detectPixel` | `in` | `found`, `notFound` | no | `at`, `color`, `tolerance` |
| `if` | `in` | one per branch, `else` | no | `branches` |
| `switch` | `in` | one per case, `else` | no | `value`, `cases` |
| `loop` | `in` | `body`, `done` | no | `repeat` (count, forever, while) |
| `end` | `in` | none | no | none |
| `goTo` | `in` | none | no | `target?` (node and input) |
| `group` | none | none | no | `size` |
| `comment` | none | none | no | `text`, `size` |
| `function` | its `in` points | its `out` points | no | `name`, `size`, `points` |
| `functionCall` | the function's `in` points | the function's `out` points | no | `functionId` |

Handles are worked out from the kind (or the function's points, or an If or Switch's rows), never stored. Later
kinds, such as the triggers in the [backlog](../backlog.md), join the same union.

### What a node shows

Nodes stay small on the canvas, like a function call: enough to follow the flow, not every setting. Each one shows:

- its **title**, which is the `label`, or the kind's name without one
- **one line** of summary at most, such as `<C-s>` or `Wait 500 ms`
- its **outputs by name**, when it has more than one

Everything else is edited in a dialog, opened by double-clicking the node. If, Switch, detection and script nodes need it
most. The dialog isn't part of the graph.

### Categories

The UI groups nodes by category. Categories live in `app/constants/nodes.ts` and aren't saved with the graph, so
regrouping never touches saved spaces.

| Category | Kinds |
| --- | --- |
| Triggers | `triggerKey`, `triggerMouse`, `triggerTime` |
| Mouse | `click`, `drag`, `moveMouse`, `scroll` |
| Keyboard | `pressKeys`, `typeText` |
| Detection | `detectImage`, `detectPixel`, `detectText` |
| Flow | `wait`, `if`, `switch`, `loop`, `goTo`, `end` |
| Data | `setVariable`, `log` |
| Windows | `focusWindow`, `focusScreen` |
| System | `openProgram`, `openUrl`, `killProcess`, `runCommand` |
| Files | `copyPath`, `movePath`, `deletePath`, `createFolder`, `readFile`, `writeFile` |
| Groups | `group`, `function`, `functionCall` |
| Script | `script` |
| Notes | `comment` |

## Triggers

What leads into a trigger decides what it does:

| Before the trigger | What it does |
| --- | --- |
| Nothing | Starts a flow |
| Only If or Switch nodes, with nothing before them | Starts a flow, but only when the conditions pass. These nodes are **guards** |
| Any other part of a flow | The flow pauses there until the trigger happens, then continues |

A space can have as many triggers as needed. The editor lists every trigger that starts a flow, and picking one moves the
canvas to it. The list shows the trigger's `label`, or its keys or button when it has none.

### Guards

```mermaid
flowchart LR
  if1["If: game is active"] -- if --> if2["If: mode == 2"]
  if2 -- if --> f5["Trigger: F5"]
  f5 --> act["Actions"]
```

- Any number of them can be chained, and all of them must pass.
- Every output works. A trigger on `else` fires everywhere except where the conditions hold.
- If several guards connect to the same trigger, passing one of them is enough.
- Conditions are checked on every press. When they don't pass, the key works as usual in the active app.

An If **after** a trigger is different: `trigger → if → flow` always catches the key, then decides what to do.

### Waiting mid-flow

```mermaid
flowchart LR
  start["Trigger: F5"] --> act["Some actions"]
  act --> wait["Trigger: left click, wait up to 2 s"]
  wait -- clicked in time --> next["More actions"]
  wait -. too late .-> ended["Flow ends"]
```

`waitTimeoutMS` sets how long the flow waits. If the trigger doesn't happen in time, the flow ends. It does nothing on a
trigger that starts a flow.

| Value | Meaning |
| --- | --- |
| `-1` | Wait forever |
| `0` | Don't wait: continue only if the input is already held down |
| Above `0` | Wait up to that many ms |

### Keyboard

`keys` is one string in [Neovim's key notation](https://neovim.io/doc/user/intro.html#key-notation):

| Keys | Meaning |
| --- | --- |
| `gd` | `g`, then `d` |
| `G` | Shift + `g` |
| `<C-s>` | Ctrl + `s` |
| `<C-A-t>` | Ctrl + Alt + `t` |
| `<D-e>` | Win + `e` (Neovim's "super" key) |
| `<C-k><C-s>` | Ctrl + `k`, then Ctrl + `s` |
| `<F5>`, `<CR>`, `<Esc>`, `<Space>`, `<Up>` | Named keys |
| `<lt>` | A literal `<` |

`gd` and `gr` are two triggers on the same canvas, each with its whole sequence:

```mermaid
flowchart LR
  gd["Trigger: gd"] --> a["Action A"]
  gr["Trigger: gr"] --> b["Action B"]
```

An output can't connect to several nodes because AHK v2 has no parallel execution: a new thread pauses the
current one. The compiler can still merge triggers that share a first key into one wait, using `InputHook`.

Sequences use AHK's default behavior, with no option to change it for now:

- The keys of a sequence don't reach the active app, not even the first one. With a `gd` trigger, `g` can't be typed
  wherever that trigger is active, so [limit it to an app](#guards) or start with a key you don't type.
- A wrong key, or waiting [too long](./settings.md#triggers), restarts the sequence from the beginning.

### Mouse

`button` can be left, right, middle, 4 or 5.

`range` limits where the click counts, as `minX`, `maxX`, `minY` and `maxY`, measured from an
[origin](./windows-and-screens.md#positions) such as a screen or the active window. With `insideRange` on, the trigger only
fires inside that area; with it off, only outside. Without a range it fires anywhere.

### Time

`triggerTime` fires on a schedule: every so often, daily, or once. See [Actions](./actions.md#time).

## Functions

A function is a box on the canvas with nodes inside. It runs in place when wired, and call nodes reuse it anywhere
in the same space.

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 500" role="img" aria-label="A function box with its points on the border, and a call node reusing it" font-family="system-ui, sans-serif" font-size="14" fill="currentColor">
  <defs><marker id="fn-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" fill="currentColor"/></marker></defs>
  <g stroke="currentColor" fill="none">
    <rect x="210" y="40" width="560" height="290" rx="10" stroke-width="1.5"/>
    <path d="M210 70H770" opacity="0.4"/>
  </g>
  <text x="224" y="60" font-weight="600">Run five laps</text>
  <rect x="20" y="145" width="120" height="50" rx="8" fill="none" stroke="currentColor"/>
  <text x="80" y="175" text-anchor="middle">Type</text>
  <rect x="310" y="135" width="120" height="72" rx="8" fill="none" stroke="currentColor"/>
  <text x="322" y="175">Loop</text>
  <text x="422" y="164" text-anchor="end" font-size="12" opacity="0.7">body</text>
  <text x="422" y="194" text-anchor="end" font-size="12" opacity="0.7">done</text>
  <rect x="490" y="95" width="110" height="44" rx="8" fill="none" stroke="currentColor"/>
  <text x="545" y="122" text-anchor="middle">Press W</text>
  <rect x="630" y="95" width="110" height="44" rx="8" fill="none" stroke="currentColor"/>
  <text x="685" y="122" text-anchor="middle">Set laps</text>
  <rect x="840" y="245" width="120" height="50" rx="8" fill="none" stroke="currentColor"/>
  <text x="900" y="275" text-anchor="middle">If / Else</text>
  <path d="M140 170H203" fill="none" stroke="currentColor" stroke-width="1.2" marker-end="url(#fn-arrow)"/>
  <path d="M217 170H310" fill="none" stroke="currentColor" stroke-width="1.2" marker-end="url(#fn-arrow)"/>
  <path d="M430 160H460V117H490" fill="none" stroke="currentColor" stroke-width="1.2" marker-end="url(#fn-arrow)"/>
  <path d="M600 117H630" fill="none" stroke="currentColor" stroke-width="1.2" marker-end="url(#fn-arrow)"/>
  <path d="M740 117H754V82H290V158H310" fill="none" stroke="currentColor" stroke-width="1.2" marker-end="url(#fn-arrow)"/>
  <path d="M430 190H460V270H763" fill="none" stroke="currentColor" stroke-width="1.2" marker-end="url(#fn-arrow)"/>
  <path d="M777 270H840" fill="none" stroke="currentColor" stroke-width="1.2" marker-end="url(#fn-arrow)"/>
  <circle cx="210" cy="170" r="7" fill="currentColor"/>
  <circle cx="770" cy="270" r="7" fill="currentColor"/>
  <text x="224" y="190" font-size="12">input_1</text>
  <text x="756" y="290" font-size="12" text-anchor="end">output_1</text>
  <text x="490" y="355" font-size="12" text-anchor="middle" opacity="0.7">The box is the definition. Its points sit on the border.</text>
  <rect x="380" y="390" width="220" height="70" rx="10" fill="none" stroke="currentColor"/>
  <text x="394" y="412" font-weight="600">Run five laps</text>
  <text x="394" y="441" font-size="12">input_1</text>
  <text x="586" y="441" font-size="12" text-anchor="end">output_1</text>
  <path d="M300 437H373" fill="none" stroke="currentColor" stroke-width="1.2" marker-end="url(#fn-arrow)"/>
  <path d="M607 437H680" fill="none" stroke="currentColor" stroke-width="1.2" marker-end="url(#fn-arrow)"/>
  <circle cx="380" cy="437" r="7" fill="currentColor"/>
  <circle cx="600" cy="437" r="7" fill="currentColor"/>
  <text x="490" y="485" font-size="12" text-anchor="middle" opacity="0.7">A call node, elsewhere in the same space, with the same points</text>
</svg>
```

Points are part of the box, not nodes. Each one is stored in the box's `points` with a label, a direction and an
`offset`, its position as a percentage of the box height. Dragging a point along the border only changes its `offset`.

Functions have no parameters. They read and write the space's variables.

## Groups and comments

A **group** only tidies the canvas. It is a container like the function box, but without points, a name to call or any
effect on the script. Edges cross its border freely, and moving it moves what's inside.

| | Holds | Runs as | Reusable |
| --- | --- | --- | --- |
| Group | Any nodes | Nothing, it's only visual | no |
| [Stack](#stacks) | Nothing, it only draws a chain as one block | The same nodes as without it | no |
| Function | Nodes, entered through points | A callable part | yes |

A **comment** is a note on the canvas. It has no handles and never reaches the script.

## Detection

Detection nodes look at the screen and leave through `found` or `notFound`. [Detection](./detection.md) covers their
fields, setting them up from a screenshot, testing them, and text recognition.

## Values

Fields that can change while a flow runs hold a formula, such as `$laps + 1`. See [Values and formulas](./values.md), and
[Conditions](./conditions.md) for If and Switch.

## Rules

These hold for every saved graph. The editor has to enforce them.

- **Function points:** inputs sit on the left border and outputs on the right, as in the draft. `offset` is a
  percentage of the box height. Points on one side stay at least 10 px apart, which also limits how far the box
  can shrink.
- **Function wiring:** a point joins outside to inside. For an `in` point, the outside edge targets it and an
  inside edge starts from it; an `out` point is the reverse. No edge crosses the border any other way.
- **Function nesting:** a box can't contain another box, not even inside a group. It can contain calls. Recursive calls
  are rejected.
- **Groups** can hold any node, including function boxes and other groups. A node belongs to the nearest function box
  around it, so a group never changes the function wiring rule.
- **Go to:** the target is any input in the same space, including an earlier one or one inside a stack. It can't cross a
  function's border in either direction.

## Stacks

A stack is only a way to draw a chain: the nodes snap together and the wires between them are hidden. Underneath they are
still ordinary nodes and edges, so stacking never changes what a script does.

- An edge with `stacked` on is drawn as two nodes snapped together. There is no stack node.
- Only nodes with exactly one input and one output can be stacked. That leaves out actions with a `failed` output.
- Only the first node of a stack can have other wires coming in. To jump into the middle, use a Go to.
- The first node's `position` places the whole stack. The others are drawn below it, in order.
- **Breaking a stack** removes the edge at the gap, so the two parts end up unconnected. The lower part gets the position
  it was drawn at.

## Storage

The graph is one JSON value, typed `SpaceGraph`, in the space's row. [Storage](./storage.md) covers the tables. Saving is
a single write, which avoids the SQL plugin's lack of transactions across calls. `graph.version` lets
us migrate old graphs. The shape maps directly onto Vue Flow: `kind` becomes `type`, `parentId` is the same.

## Known limits

- Script nodes use variables by name, so renaming a variable can break them. That is accepted: they are there for very
  custom behavior.
