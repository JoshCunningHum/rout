# Actions

Every action, what it needs, and when it gets built. The order follows the main use: real-time strategy games at 4K. Screen
detection, input, windows and recording come first, and file actions last.

- **First:** part of the first usable version
- **Next:** soon after
- **Later:** designed now, built when needed

Every parameter takes a [formula](./values.md), except choices such as a button, on/off switches and saved items such as
images. A `?` means optional.

## Outputs

An action has one input, and one output called `out`. Actions marked **✗** can fail, so they have a second output called
`failed`.

- `failed` also covers running out of time.
- If nothing is connected to `failed`, the flow ends and the error is logged.
- All of them can be put in a [stack](./node-structure.md#stacks).
- An action without `failed` that still goes wrong, such as clicking on an unplugged screen, ends the flow and logs it.

## Mouse

| Kind | Parameters | Priority |
| --- | --- | --- |
| `click` | `button`, `count`, `at?`, `modifiers`, `mode`, `holdMs?`, `gapMs?` | First |
| `drag` | `button`, `from?`, `to`, `modifiers`, `motion` | First |
| `moveMouse` | `to`, `motion` | First |
| `scroll` | `direction`, `amount`, `at?`, `modifiers` | First |

- **`button`** is left, right, middle, 4 or 5. The default is left. Mouse triggers use the same list.
- **`modifiers`** are held during the action, for Shift-click or Ctrl-drag.
- **`mode`** is `click`, `down` or `up`. `down` keeps the button held until an `up`, across as many nodes as needed.
- **`at?` and `from?`** default to the cursor.
- **`gapMs?`** is the time between clicks when `count` is above 1.

### Motion

How the cursor gets to its target:

| Motion | What it does |
| --- | --- |
| `jump` | Goes there at once. The default |
| `glide` | Moves in a straight line, over a set time |
| `path` | Replays a saved path |

A path is replayed exactly as saved and never calculated from a curve, so recorded and drawn paths work the same way. It
uses its own end point, so `to` isn't needed. A path is either fixed on the screen, or starts from wherever the cursor is
(`pathFromCursor`). `pathId` says which one. It stays when another motion is chosen, so `path` can be chosen again, and the
editor only offers `path` to nodes that have one.

**Show** in the form draws where the mouse goes over the whole app: a red line, and a cross at each click. The screen it was
recorded on is scaled to fit the app's window.

#### Path format

A path is one line of numbers separated by commas: `x1,y1,x2,y2,x3,y3`. Counting from 1, odd numbers are `x` and even
numbers are `y`.

```txt
812,440,815,441,821,443,821,443,830,446
```

- Points are evenly spaced in time, so they don't need a time of their own. The path's `rate` says how many there are per
  second. At 500 Hz, that is one every 2 ms.
- When the cursor rests, its point repeats.
- Every path keeps the rate it was made with, so it plays at the same speed on another PC.
- When playback can't keep up, it skips points instead of slowing down, and always ends on the last one.

The [rate](./settings.md#mouse) is 500 Hz by default. `glide` uses the same rate for its steps.

Paths are stored [outside the graph](./storage.md#mouse-paths), because they can hold thousands of points.

## Keyboard

| Kind | Parameters | Priority |
| --- | --- | --- |
| `pressKeys` | `keys`, `mode`, `holdMs?`, `gapMs?`, `timings?` | First |
| `typeText` | `text`, `gapMs?`, `method` | First |

- **`keys`** uses the same [Neovim notation](./node-structure.md#keyboard) as triggers. `<C-1>` is Ctrl+1, and `2a`
  presses `2`, then `a`.
- **`mode`** is `press`, `down` or `up`, as for the mouse.
- **`holdMs?` and `gapMs?`** apply to every key. Without them, the [typing settings](./settings.md) are used.
- **`timings?`** holds a separate hold and gap for each key, for recordings. Changing `keys` clears it.
- **`method`** is `type`, or `paste` for long text. Pasting puts the old clipboard back afterwards.

Use `pressKeys` for hotkeys and game keys, and `typeText` for writing.

## Windows

| Kind | Parameters | Priority |
| --- | --- | --- |
| `focusWindow` ✗ | `find`, `waitTimeoutMS` | First |
| `focusScreen` ✗ | `screen` | First |

[Windows and screens](./windows-and-screens.md) explains how they are found.

## Data

| Kind | Parameters | Priority |
| --- | --- | --- |
| `setVariable` | `variableId`, `value` | First |
| `log` | `level`, `message` | First |

`log` writes a line to the space's [log](./running.md#logs), as info, a warning or an error. For example:
`'Found it at ' + $pos`. In an exported script it does nothing.

## Time

| Kind | Parameters | Priority |
| --- | --- | --- |
| `wait` | `ms` | First |
| `triggerTime` | `schedule` | Next |

`triggerTime` is a [trigger](./node-structure.md#triggers), not an action. Its `schedule` is one of:

| Schedule | Example |
| --- | --- |
| `every` | Every 30 seconds, or every `$pause` ms |
| `daily` | At 18:00, on chosen weekdays |
| `once` | At one date and time |

- It starts a flow, and guards work in front of it: "every 30 seconds, only in the game".
- The amount of `every` is a formula. It's worked out once for each interval, so a change counts from the next one.
- Anything under 10 ms counts as 10. Windows' timers can be up to 16 ms late, so short intervals aren't exact.
- In the middle of a flow, it waits for the next matching time.
- If its own flow is still running, that turn is skipped.
- For "only between 18:00 and 22:00", use `hour()` in an If.

## Detection

| Kind | Parameters | Priority |
| --- | --- | --- |
| `detectImage` | `images`, `region?`, `waitTimeoutMS`, `savePositionTo?` | First |
| `detectPixel` | `pixels`, `where`, `at`, `region?`, `waitTimeoutMS`, `savePositionTo?` | First |
| `detectText` | `texts`, `screenshotId?`, `target?`, `region?`, `matchCase`, `saveTextTo?`, `waitTimeoutMS`, `savePositionTo?` | First |

Their outputs are `found` and `notFound`, or one for each image, text or pixel and `notFound`. In front of a trigger, they look [in the background](./detection.md#in-the-background). [Detection](./detection.md) has the details. `detectText`
needs a [text recognition engine](./detection.md#text-recognition).

Always set a `region` when possible. Searching a whole 4K screen for an image is slow.

## System

| Kind | Parameters | Priority |
| --- | --- | --- |
| `openProgram` ✗ | `path`, `args`, `workingDir?`, `waitForExit` | First |
| `openUrl` ✗ | `url` | Next |
| `killProcess` ✗ | `match`, `all` | Later |
| `runCommand` ✗ | `shell`, `command`, `hidden`, `saveOutputTo?`, `waitTimeoutMS` | First |

- **`openUrl`** only opens `http://` and `https://`. Anything else could open a file or start a program. The editor checks a plain
  URL, and the script has to check what a formula gives.
- **`args`** is a list, and each item is passed separately. An argument can't turn into a second command.
- **`openProgram`** starts in the program's own folder unless `workingDir` says otherwise. A batch file can't get arguments with quotes, `%` or
  line breaks, because `cmd` could run a part of them.
- **`match`** compares the program's name, with `equals` or `contains`. `all` ends every match instead of only the first.
  An empty name would match everything, so it's a mistake.
- **`runCommand`** runs a line in a shell, and fails when that ends with another code than 0. With a `waitTimeoutMS` of `0` it isn't waited for.
  When the time is up, the command and everything it started is ended. The analyzer warns when `command` contains a variable: text read from the
  screen or a file could then run as a command.

## Files

| Kind | Parameters | Priority |
| --- | --- | --- |
| `copyPath` ✗ | `from`, `to`, `overwrite` | Later |
| `movePath` ✗ | `from`, `to`, `overwrite` | Later |
| `deletePath` ✗ | `path`, `permanent` | Later |
| `createFolder` ✗ | `path` | Later |
| `readFile` ✗ | `path`, `saveTo` | Later |
| `writeFile` ✗ | `path`, `text`, `mode` | Later |

- Paths have to be whole, such as `C:\Files\a.txt`, and `*` and `?` can't be in them. A file that goes to a folder keeps its name.
- They work on files and folders. `overwrite` is off by default, so an existing file means `failed`.
- `deletePath` moves to the Recycle Bin unless `permanent` is on. It fails on a drive without one, such as a USB stick. It takes one exact path, without wildcards, and never a
  whole drive. The editor checks a plain path, and the script has to check what a formula gives.
- `writeFile` replaces or appends, and creates the file if it's missing.
- `readFile` puts the whole file into a text variable. It reads UTF-8 and UTF-16, and otherwise the code page of Windows. `writeFile` writes UTF-8.

## Script

| Kind | Parameters | Priority |
| --- | --- | --- |
| `script` | `backend`, `code` | First |

Raw code for one [translator](./pipeline.md#translators), such as AHK v2, for anything the other nodes can't do. It uses the
space's variables as `vars.health`.

A dictionary never changes, since two variables can have the same one. So a script sets the whole variable:

```autohotkey
hp := vars.stats["hp"]
for key, value in vars.stats
  total += value
vars.stats := vars.stats.With("hp", 50).Without("mp")
vars.stats := Map("hp", 50)
```

`Has(key)`, `Get(key, fallback)` and `Count` work as on a `Map`. AHK's `true` is the number 1, so `RoutValue.Truth(true)` is for a value that is
true or false.

## Recording

**First.** Recording creates a [stack](./node-structure.md#stacks) of the normal actions above, so everything stays editable.
That is why keys have `timings` and the mouse has saved paths.

The add menu starts one in three ways:

- **Record** starts at once, with the last choices.
- **Switch to and record** focuses an app first. It lists the open apps each time.
- **Record...** opens a popup with the choices below and the app to switch to.

The choices are saved in [Settings](./settings.md) for all spaces:

| Option | When off |
| --- | --- |
| Mouse | Clicks, movement and scrolling are left out |
| Keyboard | Keys are left out |
| Mouse paths | The cursor jumps |
| Key hold times | The typing settings are used |
| Delays between keys | The typing settings are used |
| Pauses between actions | No `wait` nodes are added |

Mouse or keyboard is always on. What is off is dropped as it comes in, not after the recording.

What you type while recording is saved in the space as plain text, so the popup warns against typing passwords.

### While recording

rout hides its own windows and shows a small bar with the time. `F9` or **Stop** ends the recording, and the cross discards
it. None of these are recorded, and neither is the way to the bar after the last action. rout's own window has the same two
buttons while it records, in case the bar can't be reached.

When switching to an app, rout's windows stay open behind it. It also works when the app's window is minimized or on another
desktop. The system is asked to bring it to the front, and recording only starts once it has the focus and a window in view.
Otherwise a message says so. That needs nothing from a window
manager. macOS switches to the app, not to one of its windows.

The app listens itself (`src-tauri/crates/recorder`), without `routd`. It never changes or blocks input, keeps the events in
memory until the recording ends, and never logs them.

| | |
| --- | --- |
| Windows | Input made by other programs is left out, so a running script isn't recorded. Programs that run as administrator can only be recorded when rout does too |
| macOS | Needs the "Input Monitoring" permission. When rout is started from a terminal, the terminal needs it |

### What becomes which node

| What you did | Node |
| --- | --- |
| Click, double-click, long press | `click`, with `count` or `holdMs?` |
| Press, move, let go | `drag` |
| Move, until the mouse rests | `moveMouse` |
| Turn the wheel one way | One `scroll` |
| Press keys after each other | One `pressKeys`, with `timings` |
| Hold a key or button while something else happens | One node with mode `down`, and one with `up` |
| Nothing for a while | `wait` |

- Keys that overlap by up to 150 ms, as in fast typing, count as after each other. More than 1 second between keys starts a new
  node.
- Positions are measured from the window that has the focus when the point is in it, and otherwise from the desktop.
- The new stack is one undo step, and goes where the add menu was opened. From a wire, it's connected to it.
- Modifiers are kept with the keys and clicks they are held for. On their own they're left out, and a message says so.

## To verify in AHK

- Holding a key or button down across steps while other input is sent.
- How closely a saved path can keep its timing in a game. The self-test checks it in a window of its own.
- Pasting without losing what was on the clipboard, including images.
