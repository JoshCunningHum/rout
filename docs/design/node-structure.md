# Node structure

What a space looks like in the database. See also [Storage](./storage.md) for the tables around it and
[Pipeline](./pipeline.md) for how it becomes a script.

The types are in `app/types/space.ts`, the shared constants in `app/constants/nodes.ts` and the table in
`app/lib/db/schema.ts`.

::: warning Ahead of the code
The code has the nodes in [Actions](./actions.md), plus If, Switch, Loop, Go to, End, groups, functions,
calls and comments. [Formulas](./values.md) are saved as the text you typed. They
become trees in the [program](./pipeline.md#program). Turning that into a script comes later.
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
    where
    range?: Value
  }
  class TriggerTime {
    schedule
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
    color?
    size?
  }
  class Comment {
    text
    size
  }
  class FunctionBox {
    color?
    size?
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
  Trigger <|-- TriggerScreen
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
| `triggerKey` | `in` (optional) | `out` | first | `keys`, `waitTimeoutMS` |
| `triggerMouse` | `in` (optional) | `out` | first | `button`, `modifiers`, `where`, `range?`, `waitTimeoutMS` |
| `triggerTime` | `in` (optional) | `out` | first | `schedule`, `waitTimeoutMS` |
| `triggerScreen` | `in` (optional) | one for each image, text or pixel | first | `look`, `every`, and the fields of the Find node for it |
| [Actions](./actions.md) | `in` | `out`, and `failed` if they can fail | without `failed` | [listed here](./actions.md) |
| `detectImage` | `in` | one for each image, `notFound` | yes | `images`, `region?` |
| `detectText` | `in` | one for each text, `notFound` | yes | `texts`, `screenshotId?`, `target?`, `region?`, `matchCase`, `saveTextTo?` |
| `detectPixel` | `in` | one for each pixel, `notFound` | yes | `pixels`, `where`, `at`, `region?`, `screenshotId?` |
| `if` | `in` | one per branch, `else` | yes | `branches` |
| `switch` | `in` | one per case, `else` | yes | `value`, `cases` |
| `loop` | `in` | `body`, `done` | first | `repeat` (count, forever, while) |
| `end` | `in` | none | last | none |
| `goTo` | `in` | none | last | `target?` (node and input) |
| `group` | none | none | no | `color?`, `size?` |
| `comment` | none | none | no | `text`, `size` |
| `function` | its `in` points | its `out` points | no | `color?`, `size?`, `points` |
| `functionCall` | the function's `in` points | the function's `out` points | yes | `functionId` |

Handles are worked out from the kind (or the function's points, or an If or Switch's rows), never stored. Later
kinds, such as the triggers in the [backlog](../backlog.md), join the same union.

### What a node shows

Nodes stay small on the canvas, like a function call: enough to follow the flow, not every setting. Each one shows:

- its **title**, which is the `label`, or the kind's name without one
- **one line** of summary at most, such as `<C-s>` or `Wait 500 ms`
- its **outputs by name**, when it has more than one

A position in the summary is an icon (`lib/nodes/places.ts`), and hovering it shows where that is. Without a
[picture of the app](./windows-and-screens.md#picking), it's drawn on a box with the size of your screen, as if the window fills it. Plain numbers only have the icon. A
formula keeps its text, and has the icon when it can be worked out with the starting values of its variables and parameters.
Random positions have none. Places that only show text, such as the log and the program view, keep the numbers.

Everything else is edited in a form beside the node, opened with a double-click or the Edit button below it. The form can
also open in its own window, which stays on that node, so several nodes can be edited at the same time.
If, Switch, Loop, and image and text detection also have a dialog. Neither is part of the graph.

### Finding a node

**Ctrl+F** opens a search at the mouse (`lib/editor/search.ts`), also while typing in a form. It looks at titles, kinds of nodes, the line of
summary, the names of points, comments, and the values in the forms. Variables are found by name. Names of fields aren't searched.

- Every word has to be somewhere in the same node, so `click confirm` finds a Click called "Confirm". A word that is nowhere in the space is
  taken for a typo, and finds what looks like it.
- The list has one row for each node, the best match first, and shows six at a time.
- Everything that matches glows on the canvas, with the letters marked. What is off the screen has an arrow at the edge.
- Picking a row goes to the node and keeps the search open. A click outside or Esc closes it. Panning and zooming don't.

The same glow and arrows show what belongs to the selected node:

| Selected | Glows |
| --- | --- |
| A Go to | Its target |
| A function call | The box of its function |
| A function, or a node in it other than those two | Every call of the function |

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
| Only If, Switch or Find nodes, with nothing before them | Starts a flow, but only when they pass. These nodes are **guards** |
| Any other part of a flow | The flow pauses there until the trigger happens, then continues |

A space can have as many triggers as needed. The editor lists every trigger that starts a flow, and picking one moves the
canvas to it. The list shows the trigger's `label`, or its keys or button when it has none.
A Go to counts as a wire here. The sidebar shows how many there are next to each space.

What a disabled node cuts off is dimmed like the node itself. `P`, or the button in the toolbar, lists the
[problems](./pipeline.md#problems) of the space, and picking one moves the canvas to it.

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
- A Find node looks [in the background](./detection.md#in-the-background), so a press never waits for it. Each of its outputs works, also **Not found**.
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

While a flow waits, the press goes to that flow and not to a trigger that starts one with the same input.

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

A name that AHK doesn't have, such as `<Return>`, is reported as a problem.

`gd` and `gr` are two triggers on the same canvas, each with its whole sequence:

```mermaid
flowchart LR
  gd["Trigger: gd"] --> a["Action A"]
  gr["Trigger: gr"] --> b["Action B"]
```

An output can't connect to several nodes because AHK v2 has no parallel execution: a new thread pauses the
current one. The translator can still merge triggers that share a first key into one wait, using `InputHook`.

Sequences use AHK's default behavior, with no option to change it for now:

- The keys of a sequence don't reach the active app, not even the first one. With a `gd` trigger, `g` can't be typed
  wherever that trigger is active, so [limit it to an app](#guards) or start with a key you don't type.
- A wrong key, or waiting [too long](./settings.md#triggers), restarts the sequence from the beginning.

### Mouse

`button` can be left, right, middle, 4 or 5.

`where` is `anywhere`, `inside` or `outside`. The last two use `range`, a region measured from an
[origin](./windows-and-screens.md#positions) such as a screen or the focused window.

### Time

`triggerTime` fires on a schedule: every so often, daily, or once. See [Actions](./actions.md#time).

### On the screen

`triggerScreen` fires when an image, text or pixel appears. See [In the background](./detection.md#in-the-background).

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
`offset`, its position as a percentage of the box height. Moving a point along the border only changes its `offset`.

The box works like a [group](#groups-and-comments): it fits its nodes, and nodes join and leave it in the same ways. Its
name is its `label`. Unlike a group, it stays when it's empty.

**Points come from wires.** After every change, the editor (`app/lib/editor/functions.ts`) looks at both ends of each wire:

- One that crosses the border is split in two, with a point in between. That covers creating a function from nodes,
  dropping a wired node into it, and wiring straight across.
- Wires to the same input point share one point. Wires to different inputs of the same node each get their own.
- A point without any wires is used before a new one is added. A new function has one input, `in`, and no output.
- When both ends are on the same side again, such as after a node leaves, the two halves become one wire. The point stays.

Points can also be added by dropping a wire on the border, or in the form of the function.

**Calls** have the name and points of their function, so they follow every change to it. A point that is removed takes its
wires on the box and on every call with it. When a call switches to another function, wires stay on points with the same
label. A call to a deleted function is an error, and has no points.

**Replace with a call** puts a call where the box is and moves every outside wire to it, along with any Go to that
continues there. The box then has no wires outside, and can go anywhere.

**Parameters** are what a call gives its function, such as where to click. Each has a name, a type and a starting value, and
is edited in the form of the function like a variable.

- A call has a field for each one. Left empty, the starting value is used. When a call switches to another function, values stay for
  parameters with the same name.
- Formulas directly in the function read them as `$name`. A function that is called from there doesn't see them.
- Nodes directly in the function can set them or save to them, until this run of the function ends. The next call starts with its own values again.
- Every call has its own values, so two flows in the same function never get in each other's way.
- A flow that starts at a trigger inside of the function has the starting values.
- A number next to the name of the box says how many there are, and hovering it lists them. They are also listed above the form of every node in
  the function.

A function can also read and write the space's variables, like any other node.

## Groups and comments

A **group** only tidies the canvas. It is a container like the function box, but without points, a name to call or any
effect on the script. Edges cross its border freely, and moving it moves what's inside.

- **Members:** a node names its group in `parentId`. Positions are always on the canvas itself, so joining, leaving and
  stacking never have to convert them. A stack is always in one group as a whole.
- **Size:** the box is worked out from its nodes, with room around them, so it grows and shrinks with them. `size`,
  starting at `position`, is the smallest it gets, and is only there after using its handles.
- **Joining:** dropping, adding, pasting or stacking a node there. Dragging a member outward makes the group bigger, so
  leaving goes through the node's menu or its form.
- **Copies** bring everything inside and the wires between them, but not the wires to other nodes.
- **Deleting** it deletes everything inside, and ungrouping only removes the box. An empty group is removed.
- **Color:** a name such as `blue`, so a theme can pick the shade. Missing is gray.

| | Holds | Runs as | Reusable |
| --- | --- | --- | --- |
| Group | Any nodes | Nothing, it's only visual | no |
| [Stack](#stacks) | Nothing, it only draws a chain as one block | The same nodes as without it | no |
| Function | Nodes, entered through points | A callable part | yes |

A **comment** is a note on the canvas. It has no handles and never reaches the script.

## Detection

Detection nodes look at the screen and leave through the output of what they found, or `notFound`. [Detection](./detection.md) covers their
fields, setting them up from a screenshot, testing them, and text recognition.

## Values

Fields that can change while a flow runs hold a formula, such as `$laps + 1`. See [Values and formulas](./values.md), and
[Conditions](./conditions.md) for If and Switch.

## Rules

These hold for every saved graph. The editor has to enforce them.

- **Function points:** inputs sit on the left border and outputs on the right, as in the draft. `offset` is a
  percentage of the box height. Points on one side are drawn at least 24 px apart, which also limits how far the box
  can shrink.
- **Function wiring:** a point joins outside to inside. For an `in` point, the outside edge targets it and an
  inside edge starts from it; an `out` point is the reverse. No edge crosses the border any other way.
- **Function nesting:** a box can't contain another box, not even inside a group. It can contain calls. Recursive calls
  are rejected.
- **Groups** can hold any node, including function boxes and other groups. A node belongs to the nearest function box
  around it, so a group never changes the function wiring rule.
- **Go to:** the target is any input in the same space, including an earlier one or one inside a stack. It can't cross a
  function's border in either direction.

## Wires

- A wire has square turns with round corners. It takes the shortest way that crosses no node, and passes above, below or between
  the ones on its way. Only when there is no such way, as with nodes on top of each other, it goes over them.
- The outputs of what was found, and `out` next to a `failed` are green, `notFound` and `failed` are red, and the rest is gray.

## Stacks

A stack is only a way to draw a chain: the nodes snap together and the wires between them are hidden. Underneath they are
still ordinary nodes and edges, so stacking never changes what a script does.

- An edge with `stacked` on is drawn as two nodes snapped together. There is no stack node.
- Every node with an input and an output can be anywhere in a stack. Triggers and Loop can only be the first, and Go to and
  End only the last. The body of a Loop has to come back to its input, so that can't be hidden. Comments and function boxes are
  never in a stack.
- **Points:** the only input or output on a side is hidden where two nodes meet. With several on that side, all of them stay and
  can be wired, also in the middle of a stack.
- **Dashed line:** with several points on a side, a dashed line inside the node shows which one the stack uses. Dragging it picks
  another one, and an output that had a wire already changes places with it. Dropped on a point of another node, it becomes a
  normal wire and the stack splits there.
- An input that is dragged to the top of its node is the one the stack uses from then on.
- When the point that holds two nodes together goes away, such as a deleted branch, the stack splits there and both parts stay put.
- The first node's `position` places the whole stack. The others are drawn below it, in order, and their own saved
  positions don't count.
- Dragging any node moves the whole stack. A whole stack can be dropped onto another one.
- A node has to be dragged over another one before the ghost shows. Getting close isn't enough.
- **Breaking a stack** removes the edge at the gap, with the × buttons that show on hover. The two parts end up
  unconnected, and the lower one moves down 20 px. Deleting a node in the middle also splits it, and both parts stay put.

Dropping a node or a stack on another joins them at the first output and the first input. In between two nodes, those keep the
points they use. It also moves the target's wires to it, but only the ones on the points that are joined:

| Dropped | The target's wires | The dropped one's own wires |
| --- | --- | --- |
| On top | Wires into the target now go into the dropped one | Output removed. Input kept only if the target had none |
| At the bottom | The target's output now leaves from the dropped one | Input removed. Output kept only if the target had none |
| In between | Stay | All removed |

A Go to or End at the bottom has no output to take over, so the target's output wire is removed.

## Storage

The graph is one JSON value, typed `SpaceGraph`, in the space's row. [Storage](./storage.md) covers the tables. Saving is
a single write, which avoids the SQL plugin's lack of transactions across calls. `graph.version` is for
[older graphs](./storage.md#older-graphs). The shape maps directly onto Vue Flow: `kind` becomes `type`, `parentId` stays
out of it, since positions are on the canvas and not inside the [group](#groups-and-comments).

## Known limits

- Script nodes use variables by name, so renaming a variable can break them. That is accepted: they are there for very
  custom behavior.
