# Releasing

A release is written on any computer and built on Windows. Nothing runs on GitHub.

```mermaid
flowchart LR
  write["just release"] -- "tag and draft" --> github["GitHub"]
  github --> build["just release-build"]
  build -- "files, then publish" --> github
```

Both need [`gh`](https://cli.github.com), signed in to an account that can write to the repo.

## just release

1. Stops when the last commit is a release already. Also when the branch isn't `main` or is behind GitHub, or when tracked files have changes.
2. Runs `just check`.
3. Collects the commits since the last release in `src-tauri/target/next-release/`, and opens Claude there to suggest a version and write the description.
   Leave with `/exit` once you're happy with it.
4. Shows both and asks. Nothing was pushed until then.
5. Sets the version in `package.json`, commits, tags, pushes, and makes a **draft** on GitHub.

Claude only writes the version and the description. The script does the rest, and adds `scripts/release-notes-end.md` to the description.

When it breaks after the tag was made, run it again: it goes on with the same description.

## just release-build

Only on Windows, with the [same things installed](https://v2.tauri.app/start/prerequisites/#windows) as for `just up`.

1. Looks up the newest release, and stops when it has its files.
2. Checks out its tag, and goes back to your branch at the end.
3. Runs the linter, the types and all tests, builds the installer, and checks that a clean Windows has every DLL.
4. Uploads the files and publishes the release. `SHA256SUMS.txt` comes last, so an upload that broke is done again.

`just release-build --try` builds and checks what is checked out, and uploads nothing. Run it before `just release` after bigger
changes, since a mistake that is found later needs a new version.

It doesn't touch the installed rout or your running spaces.

## just check-windows

What only shows on a real desktop: the self-test in AutoHotkey, the installer, and starting, replacing and stopping a space.
It uses the installer that was built last, and asks first, since it installs rout, stops your spaces, moves the mouse and types.
