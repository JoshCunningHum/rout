The first version of rout, for Windows 10 and 11 (64-bit).

**This is an early version.** The Windows app was built and checked automatically, but nobody has tried the installer or the app on Windows yet.

- Draw spaces, record the mouse and keyboard, and test image and text detection
- Export spaces as `.rout` files and import them again
- See and copy the AutoHotkey v2 script of a space. Not every node can be translated yet, and the scripts aren't confirmed on Windows

rout doesn't run spaces by itself yet.

Finding images and text needs the Microsoft Visual C++ Runtime. If yours is missing or too old, the installer offers to open Microsoft's
download.

The installer isn't signed, so Windows may show a warning. Compare the download with `SHA256SUMS.txt`:

```powershell
Get-FileHash .\rout_0.0.1_x64-setup.exe
```

`rout-selftest.ahk` checks how rout's scripts work on your computer. It types and clicks in a window of its own, moves the mouse,
and replaces what's on the clipboard.

The app is distributed under version 3 of the GPL. `licenses.zip` has the texts, and the source is the tag of this release.
