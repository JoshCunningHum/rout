---

Finding images and text needs the Microsoft Visual C++ Runtime. If yours is missing or too old, the installer offers to open Microsoft's
download.

The installer isn't signed, so Windows may show a warning. Compare the download with `SHA256SUMS.txt`:

```powershell
Get-FileHash .\rout_{version}_x64-setup.exe
```

`rout-selftest.ahk` checks how rout's scripts work on your computer. It types and clicks in a window of its own, moves the mouse,
and replaces what's on the clipboard.

The app is distributed under version 3 of the GPL. `licenses.zip` has the texts, and the source is the tag of this release.
