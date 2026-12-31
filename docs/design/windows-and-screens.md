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

The editor has a picker that lists the open windows and fills these fields in.

## Screens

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

| Origin | Good for |
| --- | --- |
| A screen | Full-screen games. The default when picking a point |
| The active window | Apps and games in a window that can move |
| The whole desktop | Points that don't belong to either |

Regions work the same way, including a mouse trigger's `range` and a detection's `region`.

- On the desktop, `x` and `y` can be negative, because a screen can sit left of or above the main one.
- Calculations keep the origin of the first position, so `$pos + position(10, 0)` stays on the same screen.
- `distance` and `contains_point` convert both sides to the desktop first.
- Everything is in real pixels, so scaling in Windows doesn't shift a click.

## Changing resolution

An image captured at 4K usually won't match at another resolution. Screenshots remember the screen size and scaling they were
captured at, and the analyzer warns when the current screen differs.

## To verify in AHK

- How to read a screen's hardware identity, including in an exported script.
- That positions stay correct when screens use different scaling.
- Whether activating a window always works, since Windows can refuse to change focus.
