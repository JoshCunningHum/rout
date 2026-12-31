# Conditions

Two nodes choose where a flow goes next: **If** and **Switch**. Both hold a list of branches with one output each, checked
from top to bottom. The first match wins, and the last output catches everything else.

```mermaid
classDiagram
  class If {
    branches: Branch[]
  }
  class Branch {
    id
    label?
  }
  class Switch {
    value: Value
    cases: Case[]
  }
  class Case {
    id
    label?
    comparand: Value
    matchCase
  }
  class Condition {
    <<abstract>>
  }
  class Compare {
    left: Value
    operator
    right: Value
    matchCase
  }
  class ActiveWindow {
    windows: WindowMatch[]
  }
  class ConditionGroup {
    match: all | any | none
  }
  If *-- "1..*" Branch
  Branch *-- "1" Condition
  Switch *-- "1..*" Case
  Condition <|-- Compare
  Condition <|-- ActiveWindow
  Condition <|-- ConditionGroup
  ConditionGroup *-- "1..*" Condition
```

## If

Each branch has a condition and its own output, and `else` is always there. One branch is a plain if / else. More branches
are "else if".

A condition is one of:

- **`Compare`**: two [formulas](./values.md) and an operator, such as `$health < $threshold * 2`.
- **`ActiveWindow`**: true while a [matching window](./windows-and-screens.md#finding-a-window) is active.
- **`ConditionGroup`**: a list of conditions where `all` (AND), `any` (OR) or `none` (NOT) must be true. Groups can hold
  other groups, so any mix of AND, OR and NOT is possible.

`($health < 60) AND ($mode == 2 OR game.exe is active)` is an `all` group holding a compare and an `any` group.

Short combinations can also be typed in one row with `&&`, `||` and `!`. Text can also be compared with
`contains`, `startsWith` and `endsWith` there. Groups are easier to read once there are more than
two or three.

Loops that run "while" something is true use the same conditions.

## Switch

A Switch compares one `value` with a list of cases, and takes the first one that is equal. Each case is only a `comparand`: a
[formula](./values.md) that gives the same type as `value`, such as `'scout'` or `$low + 5`. The `else` output is shown as
"Default". Anything other than "equals" needs an If.

## Comparing

A `Compare` in an If has one of these operators:

| Operators | Work on |
| --- | --- |
| `==`, `!=` | Two values of the same type |
| `<`, `<=`, `>`, `>=` | Numbers |
| `contains`, `notContains`, `startsWith`, `endsWith` | Text |

Text comparisons ignore upper and lower case, so `Start` equals `START`. Turning on `matchCase` for a comparison or a case
makes it exact. It has no effect on other values.

## Converting between them

| From | To | How |
| --- | --- | --- |
| Switch | If | Each case becomes a branch: `value == comparand`, with the same `matchCase` |
| If, where every branch checks if the same value equals something | Switch | That value becomes the switch value, and each branch a case |
| Any other If | Switch | The switch value becomes `true`, and each case is a branch's condition as one line |

- Blocks become one line with `&&`, `||` and `!`, which can be split into blocks again after converting back.
- An If that checks the active window can't be converted, since that can't be typed. Neither can one with an unfinished
  condition inside a block.
- Converting a Switch on `true` leaves out the `true ==` part, so the original conditions return.
- Branches keep their `id` and `label`, and both nodes call their last output `else`, so the wires stay connected.
- Converting is one step in the [undo history](./undo-redo.md).

Cases used to have an operator or a whole condition. When a space with such a Switch opens, it becomes a Switch that does the
same, or an If when that isn't possible.

Before translating, the [analyzer](./pipeline.md#analyzer) turns every Switch into an If, so translators only handle one
kind.

## Editing

On the canvas, both nodes [stay compact](./node-structure.md#what-a-node-shows): a title and one named output per branch.
The conditions are edited in a dialog, which isn't a node.

The node's form lists the branches too, and a condition of one line can be typed there. **Edit conditions** opens the dialog,
which has room for blocks. For a Switch it's a list of values. A loop's "while" works the same.

In the dialog, a comparison is one line, typed as a [formula](./values.md) such as `$health < $low + 50`, instead of the three
fields in the drawing below. Mistakes show under it, but it's saved either way. A long line can be split into blocks at its
`&&` and `||`.

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 410" role="img" aria-label="Compact If and Switch nodes on the canvas, and the separate dialog that edits the branches of one" font-family="system-ui, sans-serif" font-size="13" fill="currentColor">
  <text x="30" y="28" opacity="0.6">On the canvas</text>
  <rect x="30" y="44" width="200" height="124" rx="10" fill="none" stroke="currentColor"/>
  <text x="44" y="68" font-weight="600">Check health</text>
  <circle cx="30" cy="64" r="6" fill="currentColor"/>
  <text x="214" y="99" text-anchor="end">Critical</text>
  <circle cx="230" cy="94" r="6" fill="currentColor"/>
  <text x="214" y="125" text-anchor="end">Low</text>
  <circle cx="230" cy="120" r="6" fill="currentColor"/>
  <text x="214" y="151" text-anchor="end">Else</text>
  <circle cx="230" cy="146" r="6" fill="currentColor"/>
  <rect x="30" y="220" width="200" height="124" rx="10" fill="none" stroke="currentColor"/>
  <text x="44" y="244" font-weight="600">Level</text>
  <circle cx="30" cy="240" r="6" fill="currentColor"/>
  <text x="214" y="275" text-anchor="end">Beginner</text>
  <circle cx="230" cy="270" r="6" fill="currentColor"/>
  <text x="214" y="301" text-anchor="end">Skilled</text>
  <circle cx="230" cy="296" r="6" fill="currentColor"/>
  <text x="214" y="327" text-anchor="end">Default</text>
  <circle cx="230" cy="322" r="6" fill="currentColor"/>
  <text x="370" y="28" opacity="0.6">Dialog, opened by double-clicking the node</text>
  <rect x="370" y="44" width="580" height="346" rx="12" fill="none" stroke="currentColor" stroke-dasharray="6 4"/>
  <text x="390" y="72" font-weight="600">Edit: Check health</text>
  <text x="930" y="72" opacity="0.6" text-anchor="end">Convert to Switch</text>
  <path d="M370 88H950" fill="none" stroke="currentColor" opacity="0.35"/>
  <text x="390" y="115" opacity="0.6">If</text>
  <text x="450" y="115" font-weight="600">Critical</text>
  <rect x="450" y="126" width="130" height="28" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.6"/>
  <text x="460" y="145">health</text>
  <rect x="588" y="126" width="60" height="28" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.6"/>
  <text x="598" y="145">&lt; ▾</text>
  <rect x="656" y="126" width="130" height="28" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.6"/>
  <text x="666" y="145">30</text>
  <path d="M390 168H930" fill="none" stroke="currentColor" opacity="0.35"/>
  <text x="390" y="193" opacity="0.6">Else if</text>
  <text x="450" y="193" font-weight="600">Low</text>
  <rect x="450" y="204" width="70" height="28" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.6"/>
  <text x="460" y="223">All ▾</text>
  <rect x="478" y="238" width="130" height="28" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.6"/>
  <text x="488" y="257">health</text>
  <rect x="616" y="238" width="60" height="28" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.6"/>
  <text x="626" y="257">&lt; ▾</text>
  <rect x="684" y="238" width="130" height="28" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.6"/>
  <text x="694" y="257">60</text>
  <rect x="478" y="272" width="70" height="28" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.6"/>
  <text x="488" y="291">Any ▾</text>
  <rect x="506" y="306" width="130" height="28" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.6"/>
  <text x="516" y="325">mode</text>
  <rect x="644" y="306" width="60" height="28" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.6"/>
  <text x="654" y="325">== ▾</text>
  <rect x="712" y="306" width="130" height="28" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.6"/>
  <text x="722" y="325">2</text>
  <path d="M462 238V300" fill="none" stroke="currentColor" opacity="0.35"/>
  <path d="M490 304V334" fill="none" stroke="currentColor" opacity="0.35"/>
  <path d="M390 348H930" fill="none" stroke="currentColor" opacity="0.35"/>
  <text x="390" y="373" opacity="0.6">+ Else if</text>
</svg>
```

- **On the canvas**, an output shows its branch's `label`. Without one, it shows a single comparison as it is
  (`$health < 30`), or "Condition 2" for blocks.
- **In the dialog**, branches are listed in the order they are checked, and can be dragged, added and removed.
- **Groups** are indented blocks starting with All, Any or None, so there are no brackets to match.
- Removing a branch also removes its wire. Undo brings both back.
- Converting between If and Switch is a button in the dialog and an item in the node's menu.

## Branches as handles

An output's handle is its branch or case `id`, or `else`. Renaming or reordering rows therefore never moves a wire.

## In front of a trigger

If and Switch both work as [guards](./node-structure.md#guards). A Switch on a `mode` variable can give the same key a
different flow in each mode.

A guard on a lower row also requires the rows above it to fail, because the first match wins. Two outputs of the same
node can therefore never fire together.
