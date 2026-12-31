# Storage

Everything is in one local SQLite database, except screenshots and finished scripts. The app owns the database;
[`routd`](./running.md#two-processes) reads it and only writes logs and screens.

```mermaid
erDiagram
  folders |o--o{ folders : contains
  folders |o--o{ spaces : contains
  spaces ||--o{ space_logs : has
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
    json graph
    integer created_at
    integer updated_at
  }
  space_logs {
    integer id PK
    text space_id FK
    text run_id
    text level
    text node_id
    text message
    integer created_at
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
the sidebar can show it without reading graphs.

## Folders

- Folders nest to any depth. An empty `parent_id` or `folder_id` means the top level.
- `position` is the order inside the folder.
- A folder can't move into itself or into one of its subfolders.
- Deleting a folder moves its contents up one level, so it never deletes a space.

## Logs

Each start of a script gets a `run_id`, which groups its lines. `level` is `info`, `warning` or `error`. A line with a
`node_id` can jump to that node on the canvas. That node may have been deleted since, so it isn't a foreign key.

Logs go away with their space, and after the number of days in [Settings](./settings.md).
[Running](./running.md#logs) covers what gets logged.

## Screenshots

The [screenshots](./detection.md) behind detection nodes are files in the app data folder, and the table only describes
them. That keeps graphs small, along with saves and the [undo history](./undo-redo.md).

- `captured_at` is where the screen and the windows on it were at the time. It tells where a `region` is on the
  screenshot, and can be used to warn when the size [no longer matches](./windows-and-screens.md#changing-resolution).
- `source` is the screen or application it was taken from.
- The part inside a node's `target` is cut out when the script is built, for `routd` to search with. Exports contain only those parts, never whole
  screenshots, which can show private things.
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

Each enabled space has its finished script in the app data folder, for `routd` to run. It can always be rebuilt from the
graph, so it isn't in the database.

## Settings

Key and value pairs. See [Settings](./settings.md).
