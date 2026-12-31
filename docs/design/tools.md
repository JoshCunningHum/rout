# Tools

Some things AHK can't do, or can't do well enough. For those, rout ships small programs of its own, and scripts reach them
through `routd`.

```mermaid
flowchart LR
  ahk["AHK script"] -- command --> routd["routd"]
  other["Another platform's script"] -- command --> routd
  routd -- result --> ahk
  routd -- result --> other
  routd --> capture["rout-capture"]
  routd --> match["rout-match"]
  routd --> ocr["rout-ocr"]
```

A script only knows `routd`'s commands and never which program does the work. A tool can be replaced without changing the
translators or rebuilding any script.

| Tool | Job | Used by | Suggested engine |
| --- | --- | --- | --- |
| `rout-capture` | Takes a picture of a screen, window or region, as fast as possible | Both tools below, and [detection setup](./detection.md#setting-one-up) | Windows' own capture APIs |
| `rout-match` | Finds an image inside another, and says how close the match is | `detectImage` | OpenCV template matching |
| `rout-ocr` | Reads text and says where it is | `detectText` | PP-OCR mobile, see [Text recognition](./detection.md#text-recognition) |

The engines are *proposed* and need testing. Everything AHK already does well stays in AHK: keys, mouse, windows, and
single pixels for `detectPixel`.

## Commands

| Command | What it does |
| --- | --- |
| `routd capture` | Take a picture and save it as a file. For the editor |
| `routd find-image` | Capture, then search for an image |
| `routd read-text` | Capture, then read the text, or look for a given text |

```txt
routd find-image --image base.png --region screen:main,330,130,630,340 --tolerance 10 --wait 2000
```

`--wait` is the node's `waitTimeoutMS`. `routd` does the repeated checking itself, so a script makes one call and gets one
answer, however long the search takes. The panic key and stopping the space cancel it.

## Results

The answer is plain text, one `name=value` per line. AHK v2 has no JSON reader built in, and this needs none.

```txt
found=1
x=485
y=240
score=97
```

| Exit code | Meaning | In the flow |
| --- | --- | --- |
| `0` | Found | `found` |
| `1` | Not found in time | `notFound` |
| `2` | Something went wrong. `error=` says what | The flow ends and the error is logged |

- `x` and `y` are the center of the match, measured from the same [origin](./windows-and-screens.md#positions) as the
  region.
- `score` is how close the match is, from 0 to 100. A match counts when it's at least 100 minus the `tolerance`.
- `read-text` adds `text=`, with line breaks written as `\n`.
- New names can be added later. Existing ones never change their meaning, so older scripts and exports keep working.

## Keeping it fast

- `routd` starts a tool when it's first needed and keeps it running, so models are loaded only once. It stops them when no
  enabled space uses them.
- Only the region is captured, not the whole screen.
- Pictures pass between the tools through shared memory. During a run they are never written to disk.
- Starting `routd` for each command costs some time as well. Every script calls it through one small helper function, so
  if that turns out too slow, the function can talk to `routd`'s pipe directly, with the same commands and results.

If a tool crashes, `routd` starts it again and the command that was running returns an error.

## Exported scripts

An export has to work without rout installed. If it uses `detectImage` or `detectText`, its folder also contains `routd`
and the tools it needs. The script starts that copy for itself, and it closes with the script. Exports without them stay a
single `.ahk`.

## Other platforms

The commands are the same everywhere, and only the tools behind them differ. Karabiner can run a command, but it can't
branch on the answer the way AHK does. The result may have to come back as a Karabiner variable, which is to verify.

## To test on Windows

- How long one command takes from start to answer, compared with using the pipe.
- Reading a command's output in AHK without a console window flashing up.
- Which capture API is fastest, and which ones work with full-screen games.
- How fast a 4K region is searched, and whether `score` behaves well for small images.
- Whether virus scanners object to the tools.
