# Pipeline

How a space becomes a script.

```mermaid
flowchart LR
  graph1["Space graph"] --> analyzer["Analyzer"]
  analyzer --> problems["Problems"]
  analyzer --> program["Program"]
  program --> translator["Translator"]
  translator --> script["Script"]
  script --> run["Run"]
  script --> export["Export"]
```

| Part | Job | Knows the platform? |
| --- | --- | --- |
| Analyzer | Trims the graph, finds problems, produces an optimized program | no |
| Translator | Turns the program into a script | yes |

Both are plain TypeScript without Tauri or UI code, so they can be tested on any machine.
[Running](./running.md) covers what happens to the script.

## Analyzer

The same analyzer runs in two places, so the editor and the export never disagree:

- **Live**, shortly after each edit, to show problems on the canvas.
- **Before every run or export**, to produce the program.

It works in five steps:

1. Start from every enabled trigger that [starts a flow](./node-structure.md#triggers), along with its guards.
2. Follow edges, Go to targets and function calls. Stop at disabled nodes.
3. Drop everything that wasn't reached, plus groups and comments.
4. Flatten what's left: a Go to becomes a plain link, a Switch becomes an
   [If](./conditions.md#converting-between-them), and function boxes become callable parts.
5. [Optimize](#optimizing) the result. The live check skips this step.

### What counts as reachable

A node is reachable when a flow can get to it through edges, a Go to or a function call. So a chain with no wire into it is
fine if a reachable Go to targets it. A Go to that isn't reachable itself doesn't count.

Every output counts, including `failed` and `notFound`.

An If, Switch or Find node with no input is reachable when it guards a trigger, directly or through others. Otherwise it gets the "not
reachable" warning, like any other node.

A Go to counts as a wire, also for [what starts a flow](./node-structure.md#triggers). A trigger that a flow jumps back to is
therefore in the middle of that flow, and starts nothing. That gets the "not reachable" warning.

A flow that leaves a function goes on at the call that entered it. One that started inside the function ends there.

A guard that is off cuts off the trigger behind it, unless another guard still leads there.

### Trimming

```mermaid
flowchart LR
  subgraph before["Space"]
    f5["Trigger: F5"] --> press["Click"]
    press --> pause["Wait (disabled)"]
    pause --> typing["Type"]
    f6["Trigger: F6 (disabled)"] --> drag["Drag"]
  end
  subgraph after["Program"]
    f5b["Trigger: F5"] --> pressb["Click"]
  end
  before ==> after
```

A node with several ways in stays as long as one of them still works.

## Problems

A problem has a `severity`, a `code`, a `message` and the `nodeId` or `variableId` it belongs to. Without either, it's about the
space's settings. The editor marks the nodes, red for errors and amber for warnings, and lists everything in one menu. **Errors** stop the space from running or being exported. **Warnings** don't.

| Severity | Problem |
| --- | --- |
| Error | A required field is empty |
| Error | A variable or Go to target was deleted |
| Error | A condition group is empty, or an operator doesn't fit the value, such as `<` on text |
| Error | A formula has a mistake: wrong type, unknown function, or not finished |
| Error | A function calls itself, directly or through another function |
| Error | The platform doesn't support this node |
| Warning | Not reachable from any trigger |
| Warning | Two triggers can [fire on the same input](#trigger-conflicts) |
| Warning | One key sequence starts another, such as `g` and `gd`, and both can fire |
| Warning | A branch can never match, because an earlier one always does |
| Warning | A forever loop has no wait in it |
| Warning | The node sends a blocked key |
| Warning | A trigger waits `0` ms for a sequence, which can't be held down |
| Warning | A key or button goes down and never comes up |
| Warning | An image search covers a whole screen, which is slow. In the background, so does one for text |
| Warning | An image was captured at another resolution |
| Warning | `runCommand` contains a variable |
| Warning | A script node can bypass blocked keys or the click region |

Errors only count on nodes that end up in the program, so an unfinished flow with no trigger doesn't block the rest. The list
shows those last.

- "Not reachable" is only in the list, and only for the first node of a loose flow.
- A key that goes down counts as coming up when any reachable node lets go of it, also in another flow.

::: info Not checked yet
Blocked keys and script nodes that get around them, the click region, what a platform doesn't support, the resolution of an
image, and triggers in other spaces. What they need isn't built yet.
:::

Nodes cut off by a disabled node are dimmed instead of getting a warning, since turning that node off was a choice.

### Trigger conflicts

Two triggers with the same input only get a warning when both could really fire. rout compares all enabled spaces, not
just the open one, and shows the warning on both triggers.

| Two triggers with the same input | Warning |
| --- | --- |
| Limited to different programs | no |
| On different outputs of the same If or Switch | no |
| Mouse triggers whose ranges don't overlap | no |
| Same program, different window titles | yes, since one title can match both |
| One limited to an app, the other not | yes, they overlap in that app |
| Conditions that depend on variables | yes, rout can't tell |

Limits come from the space's `onlyIn` and from guards.

## Optimizing

Graphs are drawn to be readable, so they can repeat themselves. The optimizer (`app/lib/analyzer/optimize.ts`) removes the
repetition without changing what the script does. It runs for the [program view](#reading-it) and for a script, not after
every edit.

| In the graph | In the program |
| --- | --- |
| Several triggers behind the same condition | One shared guard |
| The space's `onlyIn` and a guard for the same app | Checked once |
| Functions, steps and variables nothing uses | Left out |
| `2 * 500` | `1000`. Only plain numbers, text, and true or false |
| A variable that nothing sets | Its first value |
| A parameter that gets the same plain value from every call, and that nothing sets | That value |
| End | A step that nothing comes after |
| A branch that can never match, such as `1 > 2` | Left out. An If with one way left becomes a link |
| A trigger behind a guard that never holds | Left out |
| Fixed waits after each other | One wait, unless something else leads to the second one |

Sequences with the same start, such as `gd` and `gr`, are joined by the translator instead, since that also has to work
between spaces.

- **What can change stays:** `random()`, `mouse_position()` and any variable that something sets are never worked out, even when
  it's only set once.
- **Mistakes stay:** dividing by zero still ends the flow when it gets there.
- **Script nodes** can use variables as `vars.health`, so those count as used. With something like `vars.%name%`, all of them do. Parameters aren't in
  `vars`.
- **Origins stay:** a joined wait keeps the ids of all its nodes, so logs and highlighting still work.

## Program

What the analyzer hands to the translator:

```mermaid
classDiagram
  direction LR
  class Program {
    variables
  }
  class Entry {
    nodeIds
    trigger
    output?
    guard?
    first
  }
  class Watch {
    nodeId
    node
    every
  }
  class Step {
    id
    nodeIds
    action
    next: per output
    functionId?
  }
  class ProgramFunction {
    entries: per input
  }
  class Problem {
    severity
    code
    message
    nodeId?
    variableId?
    counts
  }
  class Analysis
  Analysis *-- "0..1" Program
  Analysis *-- "*" Problem
  Program *-- "1..*" Entry
  Program *-- "*" Watch
  Program *-- "*" Step
  Program *-- "*" ProgramFunction
```

A program is only steps and links. Translators never see groups, switches or wires, so a new editor feature doesn't have
to change every translator. Each step keeps the ids of the nodes it came from, for logs and for highlighting the running node.

- **Next** is another step, an exit of the function around it, or nothing, which ends the flow.
- **A trigger as a step** is in the middle of a flow, which waits there.
- **A call** is a step too, also for a function box that runs in place. It names the function and the input.
- **The value of a Switch** is worked out once and shared by its branches, so `random()` gives all of them the same number.
- **A guard** is one condition. A lower output of an If also needs the rows above it to fail.
- **A watch** is a Find node in front of a trigger, or an On screen trigger. A guard asks for what it sees with a condition of the kind `onScreen`. That trigger has an entry
  for each output.
- **What a watch saves** is a step of its own (`seen`) before the first one.

There is no program when there are errors, or when nothing is reachable.

### Reading it

**Program** in the toolbar, also at the end of the problem list, shows the program as numbered lines: a block for each trigger with
what it needs, one for steps that several triggers get to, then one for each function. `→ 5` is where a line goes on when that isn't the next line. **Before** and
**After** show it without and with the optimizer. Picking a line moves the canvas to its node. **Script** is the finished text for AHK, to
copy, or a list of what can't be translated yet. With errors, it lists those instead.

## Translators

One translator per automation tool, all behind the same interface:

```mermaid
classDiagram
  class Translator {
    <<interface>>
    supports(kind)
    obstacles(program)
    translate(program, options)
    bundle(translations, settings)
  }
  Translator <|.. AhkTranslator
  Translator <|.. KarabinerTranslator
```

The platform picks the translator. `supports` tells the editor which nodes to offer, and the analyzer which ones to
report. `obstacles` lists what a translator can't write in this program, so a script never silently leaves something out.
`translate` writes one space, and `bundle` puts one or more of them into a finished script.

**Calculating with positions and regions:** the program only says `+` with a position on both sides, and each translator
works out the numbers. AHK has no such type, so its translator adds small helper functions to the script. See
[the rules](./values.md#calculating-with-positions-and-regions).

- Each side is worked out once, so `random()` or `mouse_position()` in it gives one result for all numbers.
- The tree already holds the order of the operators. The translator adds the parentheses its language needs to keep it.

| | AHK v2 (Windows) | Karabiner (macOS, later) |
| --- | --- | --- |
| Output | An `.ahk` script | Rules in Karabiner's JSON config |
| Triggers | Keys and mouse | Keys and mouse buttons |
| Guards | [`HotIf`](https://www.autohotkey.com/docs/v2/lib/HotIf.htm) | App conditions only |
| Actions | All | Key presses, and little else |
| Detection | Through [`routd`](./tools.md) | To verify |
| Loops, variables | Yes | No |

The Karabiner column is a first estimate to check that the design fits. Building it is out of scope for now.

### AHK output

`just selftest` writes a script that checks all of this on Windows, and [`just check-windows`](./releasing.md#just-check-windows) runs it.

The translator is in `app/lib/translators/ahk`. A script is the shared library (`runtime/*.ahk`), one class for each space, and one
line that starts them:

```txt
Rout.Start([Space_b12564a1], "^!F12")

; Test Space
class Space_b12564a1 {
  static v_health := 30
  static triggers := [
    { key: "^+e", when: "g1", first: "s1" }
  ]
  static g1() => this.v_health < 50 ; Low health

  ; Heal
  static s1(flow) {
    flow.Click("LButton", 1, RoutPosition(88, 139))
    return "s2"
  }
}
```

- **Names** come from the space's id, so spaces never clash in one script. What you typed as a name is only in comments and messages.
  Variables that differ only in case get a number, since AHK ignores case.
- **A step** does its work and returns the next one, and a small loop calls them until there is none. Loops and Go to need no
  nesting, and a flow can be stopped between any two steps.
- **A call** remembers where each output of the function goes on.
- **Triggers** are registered with [`Hotkey`](https://www.autohotkey.com/docs/v2/lib/Hotkey.htm). Each key has one check for all
  spaces, and the first trigger whose guard holds runs. Windows drops a check that takes too long, so there is only one.
- **A flow that waits** for a key in the middle gets the press before any trigger that starts one. A key can run several AHK threads
  (`T50`), so a flow can also wait for the key it was started with.
- **Formulas** use AHK's own operators only where both types are known and AHK does the same. Everything else goes through
  `RoutValue`, for [the same results everywhere](./values.md#functions).
- **Detection** calls [`routd`](./tools.md) without a window, and the panic key ends that too.
- **Moving the mouse** sends real mouse input, since some games ignore a cursor that is only put somewhere, and then makes sure that it's
  on the exact pixel. Glides and recorded paths follow the clock with a high-resolution timer, because AHK's `Sleep` takes at least 10 ms.
- **Dragging** with a jump moves a few pixels first. Many programs only see a drag then.
- **The wheel** turns one notch at a time, 20 ms apart.
- **A mistake** while running ends the flow and shows a notification with the name of the step.
- **Log** only does something when rout runs the space. See [Logs](./running.md#logs).

- **Key sequences** use a hotkey for the first key and an [`InputHook`](https://www.autohotkey.com/docs/v2/lib/InputHook.htm) for the others.
  With both `g` and `gd`, `g` runs once the longest gap is over. A key that doesn't belong to the sequence doesn't reach the app, but it can
  start another trigger.
- **Time triggers** look at the clock again at least every 30 seconds. A time that passed while the space was off, or more than a minute ago
  because the computer slept, is skipped.
- **Actions that can fail** throw a mistake. When something is connected to `failed`, the step catches it and goes on there.
- **Script nodes** become the body of a function. `vars` checks the type of what a script sets. Hotkeys and lines such as `#Include` count
  for a whole script, so they can't be in there.
- **Click region:** a click or drag is skipped when it would start or end outside.
- **Unexpected windows:** the title of the active window is checked before each step and each press of a button. A rule that is broken ends
  the flow, whatever is connected to `failed`.

Before running, rout checks the script with AHK's
[`/Validate`](https://www.autohotkey.com/docs/v2/Scripts.htm) switch, which loads it without running it. This catches
mistakes in script nodes, which the analyzer can't read.
