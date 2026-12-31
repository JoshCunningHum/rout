# Docs: actions, values and formulas

> This is the plan as approved. Priorities and stacks changed since; the design pages are current.

## Context

The docs describe how nodes connect and run, but most actions are only a name and a few fields, and values can't be
calculated with. This step defines the full action list with parameters and priorities, and the data types and formulas
they use.

Priorities follow the main use: real-time strategy games at 4K. Image and pixel detection, key presses, clicks and drags
come first; files and shell come last.

**Docs only, no code.** AHK details that couldn't be looked up this time are marked "to verify" on the pages.

## Decisions

| Topic | Decision |
| --- | --- |
| Failure | Actions that can fail get a second output, `failed`, so they can't be stacked. Unwired, the flow ends and the error is logged |
| Formulas | Typed, with suggestions and errors while typing, like an editor. Saved as a parsed tree, so renaming a variable is safe |
| Formula style | Like JavaScript: `$value + ' is the value'` joins text with any type. Usable in every value field: Set Var, Log, If, Switch, action parameters |
| Turing complete | If + Loop or Go to + Set Var, with lists for storage |
| Switch to a screen | Cursor to its center, and activate the topmost window there |
| Recording (later) | Creates normal editable nodes. Its options popup is saved globally |

## Pages

| Page | Content |
| --- | --- |
| `design/values.md` (new) | Data types, formulas, operators, functions. Diagram: how a formula is stored |
| `design/actions.md` (new) | Every action with parameters, outputs, priority. Recording |
| `design/windows-and-screens.md` (new) | Finding windows, remembering screens, positions. Diagram: finding a window |
| `node-structure.md`, `conditions.md`, `pipeline.md`, `running.md`, `storage.md`, `settings.md`, `project.md` | Updated to match |

Plus sidebar and index entries. This plan moves to `docs/plans/actions-and-values.md`.

## 1. Values

**Types:** `text`, `number`, `boolean`, `position` (x, y, and what it's measured from), `region`, `color`, `list`.

**A `Value` is now** a `literal`, a `variable`, an `operation` (operator and operands) or a `call` (function and
arguments). `mousePosition` becomes the function `mouse_position()`. A condition stays usable as a value.

**Operators**

| Operators | Work on |
| --- | --- |
| `+` | Numbers; two positions; or joining, when either side is text |
| `-` | Numbers, positions |
| `*` `/` `%` | Numbers. `position * number` also works |
| `==` `!=` `<` `<=` `>` `>=` | As on the Conditions page. Text ignores case |
| `&&` `\|\|` `!` | Booleans |
| `$list[0]` | Items, counted from 0 |

Unlike JavaScript, only `+` with text converts types. `'5' * 2` and `'5' == 5` are errors that suggest `to_number()`,
since text read from the screen is easy to mix up with numbers.

**Functions (first set)**

| Group | Functions |
| --- | --- |
| Number | `round` `floor` `ceil` `abs` `min` `max` `random(min, max)` |
| Text | `length` `upper` `lower` `trim` `replace` `slice` `regex_test` `regex_match(text, pattern, group)` `equals_exact` |
| Convert | `to_text` `to_number(text, fallback)` |
| Position | `position(x, y)` `get_x` `get_y` `distance` |
| Region | `region(...)` `center` `width` `height` `random_point` `contains_point` |
| Color | `red` `green` `blue` |
| List | `length` `push` `set_at` `remove_at` `includes` `join` `split` |
| Live | `mouse_position()` `pixel_color(position)` `key_down(key)` `active_window_title()` `active_window_exe()` `now()` `hour()` `minute()` `weekday()` |

- Functions return a new value and never change a variable. Only Set Var does that.
- A formula runs each time its node runs. If it fails there (divide by zero, no such item), the flow ends and logs it.
- The analyzer knows each variable's type, so type mistakes are errors while editing.
- `key_down` allows "repeat while the key is held" with a while loop, which is useful in games.

**Set Var** becomes `variableId` + `value`; the `set`/`add` choice goes away, since `$laps + 1` covers it.

**If and Switch:** both sides are formulas, so `$health < $threshold * 2` works in a normal row. The All/Any/None groups
stay for longer conditions.

## 2. Actions

Outputs are `out` unless the table says **+ failed**. Only actions without `failed` are stackable. Every parameter below
except choices and switches accepts a formula.

| Kind | Parameters | Priority |
| --- | --- | --- |
| **Mouse** | | |
| `click` | `button`, `count`, `at?`, `modifiers`, `mode` (click, down, up), `holdMs?`, `gapMs?` | First |
| `drag` | `button` (left), `from?`, `to`, `modifiers`, `motion` | First |
| `moveMouse` | `to`, `motion` | First |
| `scroll` | `direction`, `amount`, `at?`, `modifiers` | First |
| **Keyboard** | | |
| `pressKeys` | `keys`, `mode` (press, down, up), `holdMs?`, `gapMs?`, `timings?` | First |
| `typeText` | `text`, `gapMs?`, `method` (type, paste) | First |
| **Windows** | | |
| `focusWindow` **+ failed** | `find: WindowMatch[]`, `waitTimeoutMS` | First |
| `focusScreen` **+ failed** | `screenId` | Next |
| **Data** | | |
| `setVariable` | `variableId`, `value` | First |
| `log` | `level`, `message` | First |
| **Flow** | | |
| `wait` | `ms` | First |
| **System** | | |
| `openProgram` **+ failed** | `path`, `args[]`, `workingDir?`, `waitForExit` | Next |
| `openUrl` **+ failed** | `url` | Next |
| `killProcess` **+ failed** | `match` (equals or contains), `all` | Later |
| `runCommand` **+ failed** | `shell`, `command`, `hidden`, `saveOutputTo?`, `waitTimeoutMS` | Later |
| **Files**, all **+ failed** | | |
| `copyPath`, `movePath` | `from`, `to`, `overwrite` | Later |
| `deletePath` | `path`, `permanent` (off = Recycle Bin) | Later |
| `createFolder` | `path` | Later |
| `readFile` | `path`, `saveTo` | Later |
| `writeFile` | `path`, `text`, `mode` (overwrite, append); creates the file if missing | Later |

Detection: `detectImage` and `detectPixel` First, `detectText` Next, since it needs an OCR engine.

Details to document:

- **Buttons:** left, right, middle, and side buttons 4 and 5, for actions and `triggerMouse` alike.
- **Modifiers on mouse actions** cover Shift-click and Ctrl-drag, common in strategy games.
- **`pressKey` becomes `pressKeys`** and uses the same Neovim notation as triggers: `<C-1>`, `2a`. `holdMs` and `gapMs`
  apply to every key and fall back to Settings. `timings` optionally holds one hold and gap per key, for recordings.
- **`down` and `up`** keep a key or button held across several nodes. The analyzer warns about a `down` with no `up`.
- **Motion** is `jump`, `glide` (straight, with a speed) or `path`. A path is a saved list of points with times
  (`x`, `y`, `ms`), replayed exactly and never calculated. Drawn paths are saved the same way. Paths live in their own
  table, like images, and can be absolute or start from the cursor.
- **Default motion is `jump`**, replacing Macronaut's glide default, because speed matters more in real-time games.
- **`failed`** also covers a timeout. Actions without it, such as a click on an unplugged screen, end the flow and log.
- **Log** writes to the space's log. It's the one way typed or screen text can end up there, since you chose to log it.
- **Safety:** program arguments are passed separately, never joined into one command. The analyzer warns when
  `runCommand` contains a variable, since text from the screen or a file could then run as a command. Deleting goes to
  the Recycle Bin by default and takes one exact path, no wildcards.

### Time trigger

`triggerTime` (Next) has one `schedule`:

| Schedule | Example |
| --- | --- |
| `every` | Every 30 seconds |
| `daily` | At 18:00, on chosen weekdays |
| `once` | At one date and time |

It starts a flow like any trigger, works behind guards ("every 30 s, only in the game"), and counts as a start for the
analyzer. Mid-flow, it waits for the next matching time. If its flow is still running, that tick is skipped, like any
repeated trigger. For "only between 18:00 and 22:00", use `hour()` in an If.

## 3. Windows and screens

**Finding a window:** `find` is an ordered list. Each entry can match by title, program and window class, each with
`equals`, `contains`, `startsWith` or `regex`. The first entry that finds a window wins; the rest are fallbacks. This one
`WindowMatch` type is shared with `onlyIn` and the active window condition, where any entry may match.

**Screens:** rout remembers every screen it has seen, in a `screens` table: `id`, `name`, hardware identity, last size
and position. Nodes store the `id`, never "screen 2", because Windows can renumber screens. The screen is looked up each
time a node uses it: unplugged means `failed`, and once it's back it works again without changes. Two identical monitors
are told apart by the port they use. How AHK reads the hardware identity is to verify.

**Positions** are measured from one of three origins: the whole desktop, a screen, or the active window. A screen origin
survives a changed layout, and a window origin survives the window moving. This replaces the plain screen pixels in
`triggerMouse.range` and detection regions, and settles the earlier question about ranges and windows.

**4K:** searching a whole 4K screen for an image is slow, so the analyzer suggests setting a `region`. Images also
remember the screen size and scaling they were captured at, to warn when they no longer match.

## 4. Recording (later)

Recording creates a stack of normal nodes. Its popup options are saved globally in Settings:

| Option | Off means |
| --- | --- |
| Mouse paths | The cursor jumps |
| Key hold times | Typing settings are used |
| Delays between keys | Typing settings are used |
| Pauses between actions | No `wait` nodes |

Only the design fit is documented now: these fields are why `timings` and saved paths exist.

## 5. Updates to other pages

- **Node structure:** the action table moves to `actions.md`, leaving a short list; stackable rule and categories updated
  (new: Windows, System, Files); the Values section links to `values.md`.
- **Pipeline:** new problems: type mismatch, unknown function, `down` without `up`, image search with no region, variable
  in a command. `failed` counts as a normal output for reachability.
- **Storage:** `mouse_paths` and `screens` tables; capture size on `images`.
- **Settings:** jump as the default motion, and the recording options.
- **Running:** log levels from the Log node, and the exception to what is never logged.

## Open questions to list

- Do variables keep their values between restarts?
- Which regex features are safe to promise on every platform?

## Verification

- `just docs-build` and `just lint` pass; every Mermaid diagram parses.
- No leftover `pressKey`, `mousePosition` or `operation` on the design pages.
- `git status` shows changes only under `docs/`.
- You: read `values.md` and `actions.md` in `just docs`, and check that the priorities match how you play.
