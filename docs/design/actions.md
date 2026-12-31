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
- Only actions without `failed` can be put in a [stack](./node-structure.md#stacks).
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
uses its own end point, so `to` isn't needed. A path is either fixed on the screen, or starts from wherever the cursor is.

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
| `every` | Every 30 seconds |
| `daily` | At 18:00, on chosen weekdays |
| `once` | At one date and time |

- It starts a flow, and guards work in front of it: "every 30 seconds, only in the game".
- In the middle of a flow, it waits for the next matching time.
- If its own flow is still running, that turn is skipped.
- For "only between 18:00 and 22:00", use `hour()` in an If.

## Detection

| Kind | Parameters | Priority |
| --- | --- | --- |
| `detectImage` | `screenshotId`, `target`, `region?`, `tolerance`, `waitTimeoutMS`, `savePositionTo?` | First |
| `detectPixel` | `at`, `color`, `tolerance`, `waitTimeoutMS`, `savePositionTo?` | First |
| `detectText` | `screenshotId?`, `target?`, `text?`, `region?`, `matchCase`, `saveTextTo?`, `waitTimeoutMS`, `savePositionTo?` | First |

Their outputs are `found` and `notFound`. [Detection](./detection.md) has the details. `detectText`
needs a [text recognition engine](./detection.md#text-recognition).

Always set a `region` when possible. Searching a whole 4K screen for an image is slow.

## System

| Kind | Parameters | Priority |
| --- | --- | --- |
| `openProgram` ✗ | `path`, `args`, `workingDir?`, `waitForExit` | First |
| `openUrl` ✗ | `url` | Next |
| `killProcess` ✗ | `match`, `all` | Later |
| `runCommand` ✗ | `shell`, `command`, `hidden`, `saveOutputTo?`, `waitTimeoutMS` | First |

- **`args`** is a list, and each item is passed separately. An argument can't turn into a second command.
- **`match`** compares the program's name, with `equals` or `contains`. `all` ends every match instead of only the first.
- **`runCommand`** runs a line in a shell. The analyzer warns when `command` contains a variable: text read from the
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

- They work on files and folders. `overwrite` is off by default, so an existing file means `failed`.
- `deletePath` moves to the Recycle Bin unless `permanent` is on. It takes one exact path, without wildcards.
- `writeFile` replaces or appends, and creates the file if it's missing.
- `readFile` puts the whole file into a text variable.

## Script

| Kind | Parameters | Priority |
| --- | --- | --- |
| `script` | `backend`, `code` | First |

Raw code for one [translator](./pipeline.md#translators), such as AHK v2, for anything the other nodes can't do.

## Recording

**First.** Recording creates a [stack](./node-structure.md#stacks) of the normal actions above, so everything stays editable.
That is why keys have `timings` and the mouse has saved paths.

The add menu starts one in three ways:

- **Record** starts at once, with the last choices.
- **Switch to and record** focuses an app first. It asks which one the first time.
- **Record...** opens a popup with the choices below and the app to switch to.

The choices are saved in [Settings](./settings.md) for all spaces:

| Option | When off |
| --- | --- |
| Mouse paths | The cursor jumps |
| Key hold times | The typing settings are used |
| Delays between keys | The typing settings are used |
| Pauses between actions | No `wait` nodes are added |

What you type while recording is saved in the space as plain text, so the popup warns against typing passwords.

## To verify in AHK

- Holding a key or button down across steps while other input is sent.
- How closely a saved path can keep its timing. AHK's normal `Sleep` is too coarse for 2 ms steps, so this needs a more
  precise timer.
- Pasting without losing what was on the clipboard, including images.
