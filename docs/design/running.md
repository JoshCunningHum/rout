# Running

A space that is turned on is live: its script runs and its triggers are active. The play button in the canvas toolbar turns it on, and so does
**Run** in its right-click menu in the sidebar. A dot in the sidebar shows what runs. Spaces only run on Windows.

## Two processes

rout is split in two, so scripts can run without keeping the whole UI in memory:

```mermaid
flowchart LR
  app["rout app"] -- CLI commands --> daemon["routd"]
  daemon -- state and logs --> app
  daemon --> s1["Script: space A"]
  daemon --> s2["Script: space B"]
```

| | rout app | `routd` |
| --- | --- | --- |
| Job | Editor, analyzer, translators, settings | Starts, stops and watches scripts, and [finds images and text](./tools.md) for them |
| Built with | Tauri and Nuxt | A small Rust program with no window, only a tray icon |
| Runs | While the window is open | From sign-in, or the first launch, until you quit |

- **Opening rout** starts the spaces that are on and don't run yet.
- **Signing in** to Windows will start `routd` and the enabled spaces too, without the window. That comes with
  [Settings](./settings.md#general).
- **Closing the window** ends the app and frees its memory. Enabled spaces keep running.
- **The tray icon** is there while there are spaces, and it's the only one: scripts have none. It opens rout, stops everything, and quits.
  It also says when a space or a flow stopped by a mistake.
- **Quitting** from the tray icon stops every script, and then `routd`. Nothing is left behind.

### Commands

`routd` is one program with two uses: `routd serve` is the daemon, and the other commands send it a request and exit. A command starts
`routd serve` when it isn't running.

| Command | What it does |
| --- | --- |
| `routd serve` | Run the daemon. Does nothing if one is already running |
| `routd run <space> <version>` | Start a space, or replace the script that runs. Answers once it runs, or with what is wrong |
| `routd stop <space>` | Stop one space |
| `routd panic`, `resume` | Same as pressing the panic key once, and again |
| `routd status` | Every space with its state, version, last error and number of mistakes, as one line of JSON |
| `routd watch` | The same again after every change, for the app |
| `routd log <space>` | Its [log](#logs), and then each new line |
| `routd dump <space>` | All of it at once with the details and pictures, as one line of JSON, for [exporting](./storage.md#space-files) |
| `routd clear <space>` | Empties that |
| `routd values <space>` | What the variables of a running space have, as JSON. For [testing](./detection.md#testing) a node |
| `routd quit` | Stop every script, then the daemon |
| `routd find-image`, `read-text` | Used by scripts and the editor. See [Tools](./tools.md#commands) |

- Commands travel over a local pipe that only your user account can open, not a network port.
- `routd` can't translate a graph. The app writes each finished script to `scripts/<space>/<version>/` in the app data folder, together with its
  cut-out pictures, and `routd` only runs scripts from there. It takes names and never a path.
- The version is a hash of the script and its pictures. Each one has its own folder, since a running script still needs its pictures. The old
  folders are deleted once the new script runs.
- After 10 unused minutes `routd` stops, unless a space runs or the app is open.
- The installer quits `routd` first, since Windows can't replace a program that is running.

## Space manager

The space manager is the core of `routd` and the only thing that starts or stops scripts. It keeps one instance per space,
so the same space can't run twice.

- **One process for each space**, with the AutoHotkey that comes with rout. A Windows job object ends all of them when `routd` is gone, however that
  happened. Programs that a script opened stay.
- **Starting** checks the script with AHK's `/Validate` first. When it doesn't load, the old one keeps running.
- **Karabiner** (later) isn't a process. It runs its rules itself, so a space would be a set of rules in its config.

A script says how it's doing in lines on its standard output:

| Line | When |
| --- | --- |
| `ready 3 123` | Its triggers are active. The numbers are the panic key |
| `held 160,65` | What it holds down changed |
| `log step info 3 1 <node> 12 Found` | A line for the [log](#logs) |
| `clear` | The last flow that was running ended, and the space [clears its log](#logs) then |
| `error <text>` | A flow ended by a mistake |
| `values {"<id>":5}` | `routd` asked for the values of the variables, with a window message. They aren't kept or logged |
| `panic` | The panic key was pressed |

## Editing a live space

Changes don't run by themselves, since a restart ends running flows and puts variables back to their first value. While the canvas is different from what
runs, a banner at the top of it says so:

| When | Banner | Button |
| --- | --- | --- |
| The script would be different | Your changes aren't running yet | **Restart** |
| The same, but the space has errors | Fix the errors to run your changes | **Show** |
| The space stopped by a mistake | The error | **Start again** |
| A flow ended by a mistake | The error | **Dismiss** |
| The panic key was pressed | Everything is stopped | **Resume** |

The app compares the version of the script it would write now with the one that runs. Moving a node, or undoing a change, shows no banner.

## Slow mode

The snail button in the canvas toolbar makes a space wait after each node, so you can follow what its flows do. Hovering it shows
a slider for how long, from 100 to 5,000 ms. It can be set while slow mode is off too. Each space has its own.

- **It counts right away**, also for a flow that is running. The app writes the delay to `scripts/<space>/slow`, and a live script reads that after
  every node. Without the file there is no delay.
- **Only between nodes.** What a node does itself, such as typing or moving the mouse, keeps its speed. A key that one node holds and a later one
  lets go of is held for longer.
- **Exported scripts** don't have it.

## Triggers while a flow is running

rout keeps AHK's defaults:

- **The same trigger again** is [ignored](https://www.autohotkey.com/docs/v2/lib/_MaxThreadsPerHotkey.htm) until its flow
  ends.
- **A different trigger** in the same space [pauses the running flow](https://www.autohotkey.com/docs/v2/misc/Threads.htm),
  runs its own, and then the first one continues.

Spaces are separate processes, so their flows don't pause each other. In one script with several spaces, they do.

## Overlay

**Show when a flow is running** in the space's settings (`overrides.overlay`) puts a small note with the name of the space on the main screen, in a corner or in the
middle of the top or bottom. Exported scripts have it too (`runtime/overlay.ahk`).

- It's there from the first flow that starts until none is running anymore, also while one is paused or waits.
- It never gets the focus, and clicks go through it.
- Windows leaves it out of pictures of the screen, so searches see what is behind it. That needs Windows 10 version 2004 or later.
- Two spaces with the same place draw over each other.

## States

```mermaid
stateDiagram-v2
  [*] --> stopped
  stopped --> starting : enabled
  starting --> running
  starting --> failed : script error
  running --> stopped : disabled
  running --> failed : crashed
  running --> suspended : panic key
  suspended --> starting : panic key again
  suspended --> stopped : disabled
  failed --> starting : edited or retried
```

A failed space shows its last error and isn't restarted automatically, so a broken script can't restart forever.

## Stopping cleanly

1. Ask the script to exit, by closing its hidden main window. Its [exit handler](https://www.autohotkey.com/docs/v2/lib/OnExit.htm) releases any key or
   button it holds down.
2. If it's still running after 1.5 seconds, end the process.

AHK doesn't run the exit handler when its process is killed. After a forced stop, `routd` has to release held keys itself,
so scripts report which keys they are holding.

If `routd` crashes, Windows ends its scripts too.

## Panic key

Press it once and everything stops: running flows end, held keys are released and all triggers turn off. Press it again
and the triggers come back. Flows start fresh; nothing continues halfway.

- Every script listens for the first press. The first one that sees it reports it and exits, and `routd` stops all the others.
- `routd` listens for the second press while everything is stopped, but only once the key was let go of. Then it starts everything again.
- An exported script handles both presses on its own.
- The app and the tray icon show clearly when rout is suspended. Turning a space on while suspended doesn't start it until the panic ends.
- AHK's own [`Suspend`](https://www.autohotkey.com/docs/v2/lib/Suspend.htm) isn't enough: it turns off hotkeys but leaves
  running flows going.

## Logs

A sidebar at the right of the canvas shows what a space does. The newest line is at the bottom, and it stays there unless
you scroll up. **L** opens and closes it. Clicking a line goes to its node. Its width can be dragged at the left edge.

Each line starts with the time and how long it took, such as ` 12ms`, `1.50s` or `12.3m`. For a function call, that is
everything inside of it so far.

What ran inside of a function call is indented, with a line down from the call. The arrow on a call hides it, and the button at
the top does that for all calls. A closed call has the color of the worst thing inside, and the line with the error that ended a
flow is always there.

**Searching** lists only the lines with that text in the name of their node or in what they say, also from inside of closed calls. Clicking
one clears the search and goes to its place in the log, instead of to its node. **Esc** goes back to where the log was.

| Logged | Level |
| --- | --- |
| Running, restarting, stopped, panic key | Info, or a warning for the panic key |
| A flow that starts or ends | Info, or an error when it ended by a mistake |
| Desktop Duplication that can't be used | Warning, once for each reason |
| Every step, with its result and how long it took | Info, or a warning when it failed or was skipped |
| [Log](./actions.md#data) nodes | The one set in the node |

**Clear the log after every flow** in the space's settings (`overrides.clearLog`) empties it when a flow ends, as soon as no other one of the space is running
anymore. That includes the line of a mistake, but the banner of the canvas still says what it was.

### Hovering a line

Hovering a line shows everything about it next to the log. The log holds still until the mouse leaves.

| Line | What it shows |
| --- | --- |
| Find image, Find text, Find pixel | The picture of where it looked, with the match outlined, and which one it was when there are several. When no image is found, the closest one and the tolerance that would find it. How the picture was [captured](./detection.md#capturing), and how long that took |
| Click, move, drag, scroll | The screen around the mouse right before it, with the place marked |
| If, Switch, while | Each condition that was checked, what its values were, and whether it held |
| Set variable | The value before and after |
| Other steps | What each formula gave |
| A function call, the end of a flow | How many steps, the slowest three, and what went wrong |

All steps also have the program and title of the active window.

**This can contain passwords.** A line itself never has what a flow types, the text it reads from the screen, or the value
of a text variable, except for a Log node that you point at one. An error can have the path of a file or the title of a
window in it. The details have all of it, and so do the pictures. They are only in the memory of `routd`, and any program
of the same Windows user can ask for them. The only way onto the disk is [exporting](./storage.md#space-files) the space, unless its settings leave the log out. Clearing the log or closing `routd` forgets them.

### How it works

- **A line of a script** is `log KIND LEVEL FLOW DEPTH NODE MS TEXT`, where the depth is how many calls it's in. It's written when a step ends, so a long wait shows up after it.
- **Only live scripts log.** What they need for it is in `about`, next to the class of the space. Exported scripts don't have that.
- **Details** are a line `more JSON` right before it. In a live script, every formula goes through `flow.Show`, which notes what it gave and
  passes it on, so nothing is worked out twice (`ahk/details.ts`). Exported scripts don't have that. The app asks for the details of a line with `routd more`
  when it's hovered, so they don't make the log slower.
- **Pictures of a search** are the ones `routd` already looked at. The script only adds [`--keep`](./tools.md#commands). They are compressed after the answer, so the flow
  doesn't wait.
- **Pictures of the mouse** come from a line `look FLOW X Y`, right before the mouse does something. The script doesn't wait here either, so a fast program can already
  have changed on it. When too many come at once, some are left out.
- **Limit of the pictures:** 64 MB for each space, and the oldest go first. A screen that stays the same is only kept once.
- **In memory:** `routd` keeps the latest 50,000 lines of each space, and at most 32 MB of text and details. They stay when a space stops, and
  are gone when `routd` ends or the space is deleted. Without a running space or an open rout, that is after 10 minutes.
- **Reading:** the app runs `routd log` for the open space, only while the sidebar is open. It gets at most ten parts in a second.
- **Virtualized:** only the rows in view are on the page, and all have the same height, so the length of a log doesn't matter.

## To test on Windows

- That the keys of a [sequence](./node-structure.md#keyboard) such as `gd` stay hidden from the active app by default.
- Which script gets a key when two spaces catch the same one.
- That the overlay isn't in searches, pictures and `detectPixel`, and doesn't take the focus from a full-screen game.
