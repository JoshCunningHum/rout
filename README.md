# rout

Draw automations as nodes, and get a script for [AutoHotkey v2](https://www.autohotkey.com).

A **space** is one canvas. It starts with a trigger, such as a key, and goes on with clicks, keys, waits, conditions, loops,
and finding images or text on the screen.

> **This is an early version.** The app hasn't been tried on Windows yet.

![A space in rout: a key starts a loop that calls a function](docs/images/canvas.png)

**Functions** with their own values for each call:

![The form of a function call, with a value for each parameter](docs/images/function-call.png)

**Variables** of different types, in one place:

![The variables menu, with a number, a position, a region, a color, a dictionary and a list](docs/images/variables.png)

## What works, and what doesn't yet

| | |
| --- | --- |
| Drawing spaces, recording the mouse and keyboard, testing image and text detection | Yes |
| Exporting a space as a `.rout` file and importing it again | Yes |
| Running spaces from rout, on Windows | Yes. AutoHotkey comes with rout |
| Seeing and copying the AutoHotkey script of a space | Yes |

## Installing on Windows

1. Download the `-setup.exe` file from the releases page.
2. Run it. It isn't signed, so Windows may warn that it doesn't know the app. `SHA256SUMS.txt` in the release is there to check the
   download with `Get-FileHash`.
3. Finding images and text also needs the Microsoft Visual C++ Runtime. If yours is missing or too old, the installer offers to open
   [Microsoft's download](https://aka.ms/vc14/vc_redist.x64.exe).

## Spaces from other people

A space can press keys, run programs and delete files. Look through one before you use it. rout says so when a file you
import can do more than click and type.

Your own files hold everything typed into the nodes, including paths, window titles and text. Of screenshots, only the parts to
look for are in there.

## Developing

With [bun](https://bun.sh), [Rust](https://rustup.rs) and [just](https://just.systems):

```sh
just install
just up
```

`just` lists the other commands. The design is in [`docs`](./docs/index.md).

## License

GPL-2.0-or-later. The built app contains parts under the Apache License 2.0, so it's distributed under
[version 3](./licenses/GPL-3.0.txt). `scripts/licenses.ts` collects the licenses of everything in it. The Windows
app comes with [AutoHotkey](https://github.com/AutoHotkey/AutoHotkey) under version 2 or later of the GPL.
