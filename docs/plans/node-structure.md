# Docs site and node structure

> This is the plan as approved. Triggers have changed since; [Node structure](../design/node-structure.md) is current.

## Context

rout has its project setup but no data model. Before building the editor or the compiler, we need to settle
what a space, its nodes, functions and stacks look like **as stored in the database**. We also need a place
for plans, diagrams and docs: a VitePress site in `docs/`.

Out of scope: editor UI, parsing, optimizing, compiling, running.

## Decisions

| Topic | Decision |
| --- | --- |
| Space | One canvas = one script. Holds nodes, edges and variables |
| Variables | Belong to the space, like globals in one AHK process. No function parameters; functions use these |
| Outputs | One connection per output. Inputs accept many (a loop body returns to its loop) |
| Key sequences | `gd` and `gr` are two triggers, each holding its whole sequence. No key-to-key wires |
| Functions | The box on the canvas is the definition. It runs in place when wired, and call nodes reuse it within the same space |
| Stacks | Flat. Only a fixed list of one-input, one-output nodes can be stacked |

Why no fan-out: AHK v2 only simulates threads. A new one pauses the current one, so branches never run in
parallel. The compiler can later merge `gd` and `gr` into one "wait for d or r" using `InputHook`, which
accepts several end keys and a timeout.

The optional input on key triggers is replaced by the sequence. The delay threshold stays: it appears on
every key after the first, and the sequence cancels if that key doesn't arrive in time.

## Node structure

### Space

```mermaid
classDiagram
  direction LR
  class Space {
    id
    name
    createdAt
    updatedAt
  }
  class SpaceGraph {
    version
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
    position
    parentId?
  }
  class Edge {
    id
    source
    sourceHandle
    target
    targetHandle
  }
  Space *-- SpaceGraph
  SpaceGraph *-- "*" Variable
  SpaceGraph *-- "*" CanvasNode
  SpaceGraph *-- "*" Edge
  Edge --> "2" CanvasNode
```

### Nodes

```mermaid
classDiagram
  class CanvasNode {
    <<abstract>>
  }
  class KeyTrigger {
    keys: KeyStep[]
  }
  class KeyStep {
    key
    modifiers
    delayThresholdMs?
  }
  class Action {
    <<stackable>>
    id
    kind
  }
  class If {
    condition
  }
  class Loop {
    repeat
  }
  class Stack {
    items: Action[]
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
  CanvasNode <|-- KeyTrigger
  CanvasNode <|-- Action
  CanvasNode <|-- If
  CanvasNode <|-- Loop
  CanvasNode <|-- End
  CanvasNode <|-- Stack
  CanvasNode <|-- FunctionBox
  CanvasNode <|-- FunctionCall
  KeyTrigger *-- "1..*" KeyStep
  Stack o-- "2..*" Action
  FunctionBox *-- "*" FunctionPoint
  FunctionCall --> FunctionBox : functionId
  CanvasNode --> FunctionBox : parentId
```

| Kind | Inputs | Outputs | Stackable | Fields |
| --- | --- | --- | --- | --- |
| `keyTrigger` | none | `out` | no | `keys` |
| `pressKey` | `in` | `out` | yes | `key`, `modifiers`, `holdMs?` |
| `typeText` | `in` | `out` | yes | `text` |
| `click` | `in` | `out` | yes | `button`, `count`, `at?` (empty = at the cursor) |
| `moveMouse` | `in` | `out` | yes | `to` |
| `drag` | `in` | `out` | yes | `button`, `from`, `to` |
| `scroll` | `in` | `out` | yes | `direction`, `amount` |
| `wait` | `in` | `out` | yes | `ms` |
| `setVariable` | `in` | `out` | yes | `variableId`, `operation` (`set`, `add`), `value` |
| `script` | `in` | `out` | yes | `backend` (`ahk`), `code` |
| `if` | `in` | `true`, `false` | no | `condition` |
| `loop` | `in` | `body`, `done` | no | `repeat` (count, forever, while) |
| `end` | `in` | none | no | none |
| `stack` | `in` | `out` | no | `items` |
| `function` | its `in` points | its `out` points | no | `name`, `size`, `points` |
| `functionCall` | the function's `in` points | the function's `out` points | no | `functionId` |

Handles are worked out from the kind (or the function's points), never stored. Later kinds, such as other
triggers and image/OCR detection, join the same union.

### Values

A field that can change at run time (`text`, `at`, `ms`, `value`, and so on) holds a `Value`, so any of them can
use a variable:

- `literal`: text, number, boolean or `{ x, y }`
- `variable`: a `variableId`, so renaming a variable doesn't break nodes
- `mousePosition`: where the cursor is now, e.g. to save it for later with `setVariable`

A `Condition` is `left`, `operator`, `right`, with a `Value` on both sides.

### Rules

- **Function points:** inputs sit on the left border and outputs on the right, as in the draft. `offset` is a
  percentage of the box height. Points on one side stay at least 10 px apart, which also limits how far the box
  can shrink.
- **Function wiring:** a point joins outside to inside. For an `in` point, the outside edge targets it and an
  inside edge starts from it; an `out` point is the reverse. No edge crosses the border any other way.
- **Function nesting:** a box can't contain another box. It can contain calls. Recursive calls are rejected.
- **Stacks:** items live inside the stack, in order, without a position. Edges only touch the stack's own `in`
  (first item) and `out` (last item).
- **Breaking a stack** splits `items` in two at the chosen gap. The top part keeps the incoming edge and the
  bottom part keeps the outgoing one. A part with one item becomes a normal node again.

### Storage

One `spaces` row per space: `id`, `name`, `graph` (JSON, typed `SpaceGraph`), `createdAt`, `updatedAt`.
Saving is a single write, which avoids the SQL plugin's lack of transactions across calls. `graph.version` lets
us migrate old graphs. The shape maps directly onto Vue Flow: `kind` becomes `type`, `parentId` is the same.

## Work

1. **VitePress:** VitePress 1.6.4 and Mermaid 13. *Changed while building:* they are installed in `docs/` with their
   own `package.json`, because VitePress's Vite 5 replaced the app's Vite 8 at the top level. The diagram viewer (zoom,
   pan, full screen) comes from `software-factory` instead of the `vitepress-mermaid-renderer` package.
   - `docs/.vitepress/config.ts` (title, sidebar, local search), `docs/.vitepress/theme/index.ts`
     (registers the `<Diagram>` component)
   - `.gitignore`: `docs/.vitepress/cache`, `docs/.vitepress/dist`
   - `justfile`: a `docs` group with `docs` (dev server) and `docs-build`
2. **Pages**
   - `docs/index.md`: short landing page
   - `docs/project.md`: moved from `reference/` (which goes away), updated for spaces, space variables, functions
     and stacks, with the answered open question removed
   - `docs/design/node-structure.md`: the structure above, with plain monochrome diagrams and the `gd` / `gr`
     example
   - `docs/plans/node-structure.md`: this plan, moved from `plans/`
3. **Types:** `app/types/space.ts` with the model as discriminated unions on `kind`. `Stack.items` is typed as
   `Action[]`, so an If or Loop in a stack is a type error.
4. **Constants:** `app/constants/nodes.ts` with `STACKABLE_KINDS`, `FUNCTION_POINT_MIN_GAP` (10) and
   `GRAPH_VERSION` (1).
5. **Table:** add `spaces` to `app/lib/db/schema.ts`, then `just db-generate add_spaces`. The existing migrator
   (`app/lib/db/migrate.ts`) applies it on the next `just up`.

No commits unless you ask.

## Still open (listed in the docs, not blocking)

- After breaking a stack, are the two parts left unconnected (as in Scratch) or joined by a wire?
- While waiting for the rest of `gd`, does the `g` still reach the active app?
- Raw script nodes use variables by name, so renaming a variable can break them.

## Verification

- `just docs-build` succeeds, and every Mermaid block parses.
- `just lint`, `just typecheck`, `just db-check` pass, and the new migration only creates `spaces`.
- Apply both migrations to a throwaway SQLite file with `sqlite3`.
- You: `just docs` to view the diagrams in light and dark mode, then `just up` and `just db-status` to see the
  migration applied.
