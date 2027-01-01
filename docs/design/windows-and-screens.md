# Windows and screens

## Finding a window

Some windows are easy to find, others change their title or share a program. So a search is a list of ways to find the
window, tried in order:

```mermaid
flowchart LR
  a["1. Title contains 'Ranked'"] -- not found --> b["2. Program is game.exe"]
  b -- not found --> c{"Time left?"}
  c -- yes --> a
  c -- no --> f["failed"]
  a -- found --> ok["Focus it"]
  b -- found --> ok
```

Each entry is a `WindowMatch`. Everything set in it must match:

| Field | Matches |
| --- | --- |
| `title?` | The window's title |
| `exe?` | The program's file name |
| `class?` | The window class, for windows with nothing else to go by |

Each field compares with `equals`, `contains`, `startsWith` or `regex`, and has a `matchCase` option. When several windows
match, the one used most recently wins.

`waitTimeoutMS` works as it does elsewhere: `-1` keeps looking forever, `0` tries once.

The same type is used in three places:

| Used by | Meaning of the list |
| --- | --- |
| `focusWindow` | Try in order, take the first one found |
| A space's [`onlyIn`](./node-structure.md#space) | Any of them may be active |
| The active window [condition](./conditions.md) | Any of them may be active |

The editor has a picker that lists the open windows. It fills in the program only, since titles often change while a window
is open. The titles of open windows are suggested while typing. The class is typed by hand for now.

## Screens

::: warning Ahead of the code
Screens are remembered by name for now, the same one formulas use. Two identical monitors are only told apart by their
order, so they can swap. The list of every screen rout has seen, and names you can change, come later.
:::

rout remembers every screen it has seen, along with a name you can change. Nodes point at the remembered screen, never at
"screen 2", because Windows can renumber screens when something is plugged in.

| Situation | What happens |
| --- | --- |
| The layout changes | Nothing to fix. The screen is looked up each time it's used |
| The screen is unplugged | `focusScreen` leaves through `failed`. Other actions that need it end their flow and log it |
| It's plugged in again | Works again, without a restart |
| Two identical monitors | Told apart by the port they are plugged into. Swapping their cables swaps them in rout too |

A screen is recognized by its hardware identity, which is stored in the [`screens`](./storage.md#screens) table with its
last known size and place. The editor marks nodes whose screen isn't connected, but that isn't an error.

`focusScreen` moves the cursor to the center of the screen and activates the topmost window there, so both keys and clicks
go to it. If the screen has no window, only the cursor moves.

## Positions

A position is `x`, `y` and an `origin`, the place it's measured from:

| Origin | In a formula | Good for |
| --- | --- | --- |
| The window that is focused when the script runs | `position(40, 80)` | Apps and games in a window that can move. The one without a third value |
| A screen | `position(1200, 640, 'main')`, or its name, such as `'DELL U2720Q'` | Full-screen games |
| The whole desktop | `position(-500, 200, 'desktop')` | Points that don't belong to either |

Regions work the same way, including a mouse trigger's `range` and a detection's `region`: `region(left, top, right, bottom, 'main')`.
`right` and `bottom` are the first pixels outside.

### Picking

The buttons at a coordinate field hide rout, freeze every screen as a picture, and let you click a point or draw an area on
it. The picture can also be taken with the [capture key](./settings.md#detection), or of a single window. Pictures only stay
in memory while picking, since a screen can show private things.

The one exception is a position for a node that [shows it as an icon](./node-structure.md#what-a-node-shows), when it was picked on a window.
Only that window is cut out of the screen, with anything that was in front of it. That picture is saved as a [screenshot](./storage.md#screenshots), and hovering the icon shows the point on it. Picking again replaces it.
For a position on the screen, it also has where the corner of the window was. Scripts never have it, but exported files do.

The screen is what it's measured from, unless the bar at the bottom says Window or Desktop. rout remembers the last choice. For Window, that is
the one under the point, and an area belongs to the window under its center. On a picture of a single window, it's always measured from that
window, since the screen isn't known there.

### The focused window

A search in `routd` and the script itself both ask Windows which window has the focus, and where its visible frame is
(`src-tauri/crates/screen/src/windows.rs`, `RoutScreen.Focused`). While the focus moves, there can be none for a moment, so they ask again for
up to 200 ms. After that, the error says whether no window had the focus, or which program didn't say where its window is.

`main` is always the main screen. Other screens go by their own name, and a second one with the same name gets ` 2`. Names you
can change come with the [`screens`](./storage.md#screens) table.

- On the desktop, `x` and `y` can be negative, because a screen can sit left of or above the main one.
- Calculations keep the origin of the first position, so `$pos + position(10, 0)` stays on the same screen.
- `distance` and `contains_point` convert both sides to the desktop first.
- Everything is in real pixels, so scaling in Windows doesn't shift a click.

## Changing resolution

An image captured at 4K usually won't match at another resolution. Screenshots remember the screen size and scaling they were
captured at, and the analyzer warns when the current screen differs.

## To verify in AHK

- That a window's corner is the same for the picker and for AHK. The picker leaves out the invisible border that Windows
  puts around a window, and AHK may count it.
- How to read a screen's hardware identity, including in an exported script.
- That positions stay correct when screens use different scaling.
- Whether activating a window always works, since Windows can refuse to change focus.
