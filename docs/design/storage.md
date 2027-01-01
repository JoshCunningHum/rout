# Storage

Everything is in one local SQLite database, except screenshots and finished scripts. The app owns the database;
[`routd`](./running.md#two-processes) reads it and only writes screens.

```mermaid
erDiagram
  folders |o--o{ folders : contains
  folders |o--o{ spaces : contains
  spaces ||--o{ screenshots : uses
  spaces ||--o{ mouse_paths : uses

  folders {
    text id PK
    text parent_id FK
    text name
    integer position
  }
  spaces {
    text id PK
    text folder_id FK
    text name
    integer position
    integer enabled
    integer trigger_count
    json only_in
    json graph
    json versions
    integer changed
    integer created_at
    integer updated_at
  }
  screenshots {
    text id PK
    text space_id FK
    text file_name
    integer width
    integer height
    json captured_at
    text source
  }
  mouse_paths {
    text id PK
    text space_id FK
    json origin
    integer rate
    text points
    json place
  }
  screens {
    text id PK
    text name
    text hardware_id
    json last_bounds
    integer last_seen_at
  }
  settings {
    text key PK
    json value
  }
```

`trigger_count` is how many [triggers](./node-structure.md#triggers) start a flow in the space. It's counted on every save, so
the sidebar can show it without reading graphs. `only_in` has the apps the space
[only works in](./settings.md), in the same way. The sidebar shows both as numbers, and hovering one lists the triggers or the apps.

The icons of those apps are PNG files in the `icons` folder of the app data, named after the program. An icon can only be found while
its app is open, which it is when picked with **Pick an open app**. After that, the file is used. Icons aren't in exported files.

`versions` and `changed` are for [space files](#space-files).

### Older graphs

`version` in the graph goes up when nodes are saved in another form. `app/lib/spaces/upgrade.ts` turns older ones into the new form when a space is opened, a
file is imported, or nodes are pasted. It only goes one way: an older rout can't use a graph of a newer one.

| Version | What changed |
| --- | --- |
| 2 | Image and text nodes have a [list](./detection.md#several-at-once) of what to find. The first one has the id `found`, so the wires stay |

## Folders

- Folders nest to any depth. An empty `parent_id` or `folder_id` means the top level.
- `position` is the order inside the folder.
- A folder can't move into itself or into one of its subfolders.
- Deleting a folder moves its contents up one level, so it never deletes a space.

## Space files

**Export** in a space's menu saves it as one `.rout` file, and **Import** adds such files. Importing the same file again never makes a
second space.

The file is JSON (`app/lib/spaces/file-schema.ts`):

| Field | Contents |
| --- | --- |
| `format`, `formatVersion` | `rout/space` and `1` |
| `space` | `id`, `name`, `versions` and `graph` |
| `pictures` | As base64 PNG: the parts of screenshots that detection nodes use, and the apps that positions were picked on |
| `paths` | The [mouse paths](#mouse-paths) that nodes use |
| `log` | What the space did, for finding out what went wrong. Missing when that is nothing, or when it's turned off |

- **Not in it:** the folder, whether the space is on, the rest of the screenshots that detection uses, and the windows that were on them.
- **In it:** everything typed into nodes, also file paths, window titles and texts. Also the whole window of an app that a position
  was picked on, which rout says after exporting.
- **The log** is on by default, and **Include the log** in the space's settings (`overrides.leaveOutLog`) turns it off. It has `lines`, each with
  its `details` and `picture`, and `pictures` as base64 JPEG by id. Only the latest 32 MB of pictures are in it, and a line whose picture is missing has
  `null`. It can [contain passwords](./running.md#hovering-a-line). `routd` gives it when the file is saved, and the space is exported without it if that fails.
- **Importing** leaves the log out.
- After importing, a picture is all there is of its screenshot. Looking for another part needs a new screenshot.

### Versions

Every version has an id of its own, and `versions` lists them from first to last. The number that is shown is how many there are.
Exporting adds one if the space changed since the last one (`changed`). A new name counts as a change. Another folder doesn't.

A number alone can't tell two files apart that were both made from version 3. The list can.

| Compared with yours, by `id` | What happens |
| --- | --- |
| You don't have it | Added at the top level, turned off |
| The same version, and yours is unchanged | Nothing |
| Yours is an earlier version of the file, and is unchanged | Updated. Its folder and whether it's on stay |
| Yours has changes, the file is older, or both were changed separately | rout asks: replace yours, keep both, or cancel |

**Keep both** adds a separate space with a new `id` and no versions.

### Files from other people

- A file is checked completely before anything is saved. Unknown fields are left out, and pictures are written again as new files.
- Pictures and paths get new ids, so a file can't change another space.
- rout says when an imported space can run programs, commands or code, or delete files.
- A file from a newer rout isn't imported.

## Logs

[Logs](./running.md#logs) aren't stored. `routd` only keeps them in memory, and an [exported file](#space-files) can have a copy.

## Screenshots

The [screenshots](./detection.md) behind detection nodes, and those of apps that [positions were picked on](./windows-and-screens.md#picking), are files in the app data folder, and the table only describes
them. That keeps graphs small, along with saves and the [undo history](./undo-redo.md).

- `captured_at` is where the screen and the windows on it were at the time. It tells where a `region` is on the
  screenshot, and can be used to warn when the size [no longer matches](./windows-and-screens.md#changing-resolution).
- `source` is the screen or application it was taken from.
- The part inside each `target` is cut out when the script is built, for `routd` to search with. Exports contain only those parts,
  since a whole screenshot can show private things.
- A node has the ids of its positions' pictures in `pictures`, by field. They are only to look at, and exports have all of each.
- Taking a screenshot again adds a new one, so undo can bring the old one back. Unused ones are deleted when the space
  closes. Deleting a space deletes its screenshots too.

## Mouse paths

`points` is one line of numbers, `x1,y1,x2,y2`, with `rate` points per second. [Path format](./actions.md#path-format)
explains it. `origin` is what they are measured from: the window that had the focus when the path starts, or the desktop.
`place` is where it was recorded, only to show it: the corner it's measured from and the screens. The first paths don't have
it. A path that starts at the cursor only uses the differences between its points. Unused paths are cleaned up like screenshots,
and pasting a node into another space leaves its path behind.

## Screens

Every [screen](./windows-and-screens.md#screens) rout has seen, shared by all spaces. `routd` adds and updates them, since
it notices when a screen is plugged in. Removing one that a node still uses isn't possible.

## Scripts

Each enabled space has its finished script in the app data folder, for [`routd`](./running.md#commands) to run. It can always be rebuilt from the
graph, so it isn't in the database.

## Settings

Key and value pairs. See [Settings](./settings.md).
