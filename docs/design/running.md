# Running

An enabled space is live: its script runs and its triggers are active. There is no separate Start button.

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

- **Signing in** to Windows starts `routd` and the enabled spaces, without the window. This can be turned off in
  [Settings](./settings.md#general).
- **Closing the window** ends the app and frees its memory. Enabled spaces keep running.
- **Quitting rout**, from the app or the tray icon, stops every script, and then `routd`. Nothing is left behind.

### Commands

> For now only `serve`, `quit`, `find-image` and `read-text` exist. A command starts `routd serve` when it isn't running.

`routd` is one program with two uses: `routd serve` is the daemon, and the other commands send it a request and exit.

| Command | What it does |
| --- | --- |
| `routd serve` | Run the daemon. Does nothing if one is already running |
| `routd sync` | Start, stop or restart scripts to match the enabled spaces |
| `routd restart <space>` | Restart one space |
| `routd panic` | Same as pressing the panic key |
| `routd status` | List the spaces and their states |
| `routd watch` | Keep printing state changes and log lines as JSON, for the app |
| `routd quit` | Stop every script, then the daemon |
| `routd find-image`, `read-text` | Used by scripts and the editor. See [Tools](./tools.md#commands) |

- Commands travel over a local pipe that only your user account can open, not a network port.
- `routd` can't translate a graph. The app saves each finished script in the app data folder, and `routd` only runs
  scripts from there. That is also how spaces can start without the app.
- `routd` reads the enabled spaces and settings from the database, and writes only logs and known
  screens. The app does everything else, including migrations.
- After an update, the app restarts a `routd` whose version doesn't match its own.

## Space manager

The space manager is the core of `routd` and the only thing that starts or stops scripts. It keeps one instance per space,
so the same space can't run twice.

```mermaid
classDiagram
  direction LR
  class SpaceManager {
    instances: by space id
    sync()
    panic()
  }
  class ScriptInstance {
    <<interface>>
    spaceId
    runId
    state
    start(script)
    stop()
  }
  SpaceManager o-- "*" ScriptInstance
  ScriptInstance <|.. AhkInstance
  ScriptInstance <|.. KarabinerInstance
```

- **`AhkInstance`** is one process per space, using the AHK that comes with rout.
- **`KarabinerInstance`** (later) isn't a process. Karabiner runs its rules itself, so an instance is the space's set of
  rules in its config.

`sync()` compares the enabled spaces with the running instances, and starts, stops or restarts only what differs. It runs
when `routd` starts, when a space is turned on or off, and after an edit or a settings change.

## Editing a live space

```mermaid
sequenceDiagram
  participant E as Editor
  participant A as Analyzer
  participant M as routd
  participant S as Script
  E->>A: edited graph
  A-->>E: problems
  alt no errors
    A->>M: new script, then sync
    M->>S: stop
    M->>S: start the new one
  else errors
    Note over M,S: the last working script keeps running
  end
```

The restart waits until the edits pause for a moment, so it doesn't happen on every keystroke. A restart stops running
flows and resets variables. Changes that don't affect the script, such as moving a node, don't restart it.

## Triggers while a flow is running

rout keeps AHK's defaults:

- **The same trigger again** is [ignored](https://www.autohotkey.com/docs/v2/lib/_MaxThreadsPerHotkey.htm) until its flow
  ends.
- **A different trigger** in the same space [pauses the running flow](https://www.autohotkey.com/docs/v2/misc/Threads.htm),
  runs its own, and then the first one continues.

Spaces are separate processes, so their flows don't pause each other. In one script with several spaces, they do.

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

1. Ask the script to exit. Its [exit handler](https://www.autohotkey.com/docs/v2/lib/OnExit.htm) releases any key or
   button it holds down.
2. If it's still running after a short timeout, end the process.

AHK doesn't run the exit handler when its process is killed. After a forced stop, `routd` has to release held keys itself,
so scripts report which keys they are holding.

If `routd` crashes, its scripts must not keep running without it. Any that do are stopped when it starts again, before new
ones start.

## Panic key

Press it once and everything stops: running flows end, held keys are released and all triggers turn off. Press it again
and the triggers come back. Flows start fresh; nothing continues halfway.

```mermaid
sequenceDiagram
  actor U as You
  participant M as routd
  participant S as Scripts
  U->>M: panic key
  M->>S: stop all
  Note over M: every space is suspended
  U->>M: panic key again
  M->>S: start the enabled spaces
```

- The key is also built into every script, so it still works if `routd` hangs. The script reports the panic before it
  exits, so `routd` suspends everything no matter which side saw the key first.
- An exported script handles both presses on its own.
- The app and the tray icon show clearly when rout is suspended. Turning a space on while suspended doesn't start it until the panic ends.
- AHK's own [`Suspend`](https://www.autohotkey.com/docs/v2/lib/Suspend.htm) isn't enough: it turns off hotkeys but leaves
  running flows going.

## Logs

Scripts [write to standard output](https://www.autohotkey.com/docs/v2/lib/FileAppend.htm) and `routd` saves the lines
to `space_logs` in batches.

| Logged | When |
| --- | --- |
| Start, stop, panic, crash | Always |
| A trigger fired, a flow ended | Always |
| Warnings and errors | Always |
| [Log](./actions.md#data) nodes | Always, at the level set in the node |
| Every step | Only with detailed logging on |

What a flow types and the text it reads from the screen are never logged, since they can contain passwords. The
exception is a Log node that you point at such a value. Exported
scripts don't log.

## To test on Windows

- That the keys of a [sequence](./node-structure.md#keyboard) such as `gd` stay hidden from the active app by default.
- Whether AHK releases held keys by itself on a normal exit.
- Whether `routd` and a script can both listen for the panic key.
- Which script gets a key when two spaces catch the same one.
- Whether scripts always stop when `routd` crashes.
- The best way to ask an AHK process to exit from outside.
