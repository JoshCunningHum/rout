# Tools

Some things AHK can't do, or can't do well enough. `routd` does those itself, and scripts reach them through its commands.

```mermaid
flowchart LR
  ahk["AHK script"] -- command --> routd["routd"]
  other["Another platform's script"] -- command --> routd
  app["rout app, for Test now"] -- command --> routd
  routd -- result --> ahk
  routd -- result --> other
  routd -- result --> app
```

A script only knows the commands and never what does the work, so an engine can be replaced without changing the
translators or rebuilding any script.

| Job | Used by | Engine |
| --- | --- | --- |
| Capture a region | The jobs below | `xcap`, which uses GDI on Windows, or [Desktop Duplication](./detection.md#capturing) |
| Find an image | `detectImage` | Our own [exact search](./detection.md#finding-an-image) |
| Find a pixel | `detectPixel` | Our own |
| Read text | `detectText` | PP-OCR through ONNX Runtime, see [Text recognition](./detection.md#text-recognition) |

They are all inside `routd` rather than separate programs. There is nothing to pass between them, and one file to ship with
an export. The cost is that a crash in the text engine takes `routd` down with it. If that happens in practice, it can move to
a program of its own behind the same command.

Everything AHK already does well stays in AHK: keys, mouse and windows.

## Commands

| Command | What it does |
| --- | --- |
| `routd find-image` | Capture, then search for an image |
| `routd read-text` | Capture, then read the text, or look for a given text |
| `routd find-pixel` | Capture, then look for a color |

```txt
routd find-image --image base.png --region screen:main,330,130,630,340 --tolerance 10 --wait 2000
```

| Option | For | Meaning |
| --- | --- | --- |
| `--image` | image | The picture to find. Several times for [several](./detection.md#several-at-once) |
| `--color` | pixel | The color to find, such as `#ff8800`. Several times for several |
| `--tolerance` | image, pixel | 0 to 100, and 10 when missing. With several, one for each in the same order, or none |
| `--closest` | all | Also say how each of them did in `each=`, and where the closest image or pixel is when none is found. A bit slower |
| `--text` | text | A [regular expression](./values.md#regular-expressions). Any text when missing or empty. Several times for several |
| `--match-case` | text | Uppercase and lowercase are different |
| `--region` | all | `window:`, `desktop:` or `screen:NAME:`, then left, top, right and bottom. The main screen when missing |
| `--wait` | all | In ms. `-1` is forever, and `0` when missing looks once |
| `--every` | all | Keep looking instead, at least this many ms apart. See [the pipe](#the-pipe) |
| `--capture` | all | `standard` when missing, or `duplication`. See [Capturing](./detection.md#capturing) |
| `--keep` | all | `SPACE:FLOW`. Keep the picture for the [log](./running.md#logs) of a running space |
| `--in` | all | Look in this picture instead of on the screen, with a `picture:` region. For the editor |

`--wait` is the node's `waitTimeoutMS`. `routd` does the repeated checking itself, so a script makes one call and gets one
answer, however long the search takes. Closing the command cancels it.

## Results

The answer is plain text, one `name=value` per line. AHK v2 has no JSON reader built in, and this needs none.

```txt
found=1
which=0
x=485
y=240
width=90
height=60
score=97.4
ms=3
```

| Exit code | Meaning | In the flow |
| --- | --- | --- |
| `0` | Found | The output of `which` |
| `1` | Not found in time | `notFound` |
| `2` | Something went wrong. `error=` says what | The flow ends and the error is logged |

- `x` and `y` are the center of the match, measured from the same [origin](./windows-and-screens.md#positions) as the
  region.
- `which` is the number of the image, text or pixel that was found, counted from 0 in the order of the options. With `--closest`, it's the closest image.
- `score` is how close the match is, from 0 to 100. A match counts when it's at least 100 minus its `tolerance`.
- `read-text` adds `text=` with everything it read, and `match=` with the part that matched. `x` and `y` are the center of
  that part. Line breaks are written as `\n`, and a backslash as `\\`.
- `ms` is how long the last look took, and `capturems` the part of it for the picture. `capture` is the way it was taken, and `instead` says why that isn't the one that was asked for.
- `each` is a JSON list with `found`, `score`, `at` and `text` of every one of them, for **Test now**.
- An image that is larger than the region is an error, which says which one.
- New names can be added later. Existing ones never change their meaning, so older scripts and exports keep working.

## Keeping it fast

- A command starts `routd serve` when it isn't running, and the models stay loaded after the first use. Without a running
  space or the app, it stops by itself after 10 unused minutes.
- Only the region is captured, not the whole screen. Pictures are never written to disk. Only `--keep` keeps one, in memory.
- The list of screens and the pictures to find are kept between searches. They are read again when the screens or the file changed.
- While waiting, a picture that is the same as the last one isn't searched again, and only the lines of text that changed
  are read again.
- After each look it rests for as long as the look took, for 250 ms at most, and never looks more often than every 16 ms. In a game every
  picture is new, so without this, waiting for a text would keep the processor busy all the time. A smaller region makes each look faster.
- Starting `routd.exe` for each command costs some time as well, so scripts ask the running `routd` through its pipe (`runtime/pipe.ahk`).
  They only start `routd.exe` when nothing answers there, such as for the first search of an export. `check-running.ps1` measures both.

### The pipe

`\\.\pipe\routd-<user name>` on Windows, which only that user can open. A request is one line of JSON, with full paths for files:

```json
{"arguments":["find-image","--image","C:\\base.png","--wait","2000"],"plain":true}
```

With `plain`, the answer is `code=` with the exit code, then the same lines that the command prints, and an empty line at the end. Without
it, the answer is a line of JSON. Closing the pipe ends the search, which is what the panic key and stopping a space do. `routd` checks for that after every look.

With `--every`, the pipe stays open. It gets an answer right away, and another one each time something changed: what was found, where, or the text. A look that
fails is an answer too, and the next one can work again.

## The Visual C++ Runtime

On Windows, `routd` needs the Microsoft Visual C++ Runtime, because the ready-made ONNX Runtime does. rout itself doesn't.

- The installer checks for it, and offers to open Microsoft's download when it's missing or too old
  (`src-tauri/windows/installer.nsh`).
- It isn't in the installer. The GPL leaves out the source of system libraries only when they don't come with the program.
- An export with `routd` needs it as well, so its message has to say so.

## Exported scripts

An export has to work without rout installed. If it looks at the screen for anything, its folder also contains `routd`.
The script starts that copy for itself, and it closes with the script. Exports without them stay a
single `.ahk`.

## Other platforms

The commands are the same everywhere, and only the tools behind them differ. Karabiner can run a command, but it can't
branch on the answer the way AHK does. The result may have to come back as a Karabiner variable, which is to verify.

## To test on Windows

- How long one command takes from start to answer, compared with using the pipe.
- Reading a command's output in AHK without a console window flashing up.
- How long a capture takes, and whether it works with full-screen games. A faster one can replace it in the `screen` library.
- How fast a 4K region is searched.
- That other accounts on the computer can't open the pipe.
- Whether virus scanners object to `routd`.
