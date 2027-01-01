# Settings

Settings apply to every space, though a space can [override](#per-space) two of them. Most come from [Macronaut](https://github.com/gtjevptje/Macronaut/blob/main/docs/manual/settings.md).
Defaults marked * are Macronaut's; the others are proposed.

| Group | Setting | Default |
| --- | --- | --- |
| General | Start with Windows | on |
| Canvas | Snap to the grid | off |
| | Line up with other nodes | off |
| | Line up connected points | off |
| Safety | Panic key | `<C-A-F12>` |
| | Blocked keys | none |
| | Stop on an unexpected window | off |
| | Pause when the space's app isn't focused | off |
| | Click region | off |
| Mouse | Default motion | jump |
| | Path rate | 500 Hz |
| | Glide time | 300 ms |
| Detection | Capture key | `<C-A-F11>` |
| Typing | Typing speed | 10 characters per second * |
| | Gap between keys | 50 ms * |
| | Key hold time | 60 ms * |
| Input | Input method | Standard |
| Recording | Stop key | `<F9>` |
| | Mouse | on |
| | Keyboard | on |
| | Mouse paths | on |
| | Key hold times | on |
| | Delays between keys | on |
| | Pauses between actions | on |
| Triggers | Longest gap between keys in a sequence | 1000 ms |

Changing a setting that affects scripts rebuilds them, and the canvas offers to [restart](./running.md#editing-a-live-space) the space.

## General

**Start with Windows** starts [`routd`](./running.md#two-processes) when you sign in, so enabled spaces are live without
opening the app.

## Canvas

What happens to nodes while they are dragged (`app/lib/editor/snapping.ts`). A stack, a group or a selection moves as one piece.

- **Snap to the grid:** the top left corner lands on steps of 10 px.
- **Line up with other nodes:** edges and centers snap to those of the nodes in view when they're within 6 px, with a thin line that shows
  what lines up. This comes before the grid.
- **Line up connected points:** something that is dragged snaps up or down to where one of its wires is straight, also within 6 px. Only
  wires to what isn't dragged count. Dragging a point of a function does the same, for the wires on both sides of it. This comes before the other two.

Dropping on a stack comes before all of them. These three are saved on this computer and never in a space or its file, so they
don't change what someone else sees.

## Safety

- **Panic key:** stops everything, and turns it back on when pressed again. See [Running](./running.md#panic-key).
  Macronaut uses Esc, but rout's scripts are always live, so normal use of Esc would keep triggering it.
- **Blocked keys:** keys that scripts never send, such as `<D-r>` or `<A-F4>`. Your own typing isn't affected. A step
  that would send one is skipped and logged.
- **Stop on an unexpected window:** a list of window titles, used as an allow list or a deny list. When a window breaks
  the rule, running flows stop.
- **Pause when the space's app isn't focused:** running flows wait between steps until one of the space's `onlyIn` windows is
  active again. Spaces without `onlyIn` aren't affected. Without this setting, `onlyIn` only decides whether a trigger
  fires, and a flow that has started keeps going.
- **Click region:** clicks outside the chosen area are skipped and logged.

::: warning
Script nodes run your own code, which rout can't check. They can send blocked keys and click outside the region. The
analyzer warns about them when either setting is on.
:::

## Mouse

The default motion applies to nodes that don't choose their own. Macronaut glides by default, but jumping is faster, which
matters more in real-time games.

- **Path rate:** how many points per second a recorded path has, and how many steps a glide makes. See
  [Path format](./actions.md#path-format).
- **Glide time:** how long a glide takes, whatever the distance. At 500 Hz, 300 ms is 150 small steps.

## Detection

The capture key takes the [screenshot](./detection.md#setting-one-up) for the selected detection node. It does nothing
when no such node is selected.

## Recording

What a [recording](./actions.md#recording) keeps. The popup shown before recording edits these same settings.
The stop key can't be changed yet.

## Input method

How keys and clicks are sent. Some games ignore the standard way.

| Method | For |
| --- | --- |
| Standard | Most apps |
| Scan codes | Games that read raw input |
| Driver (later) | Games that block simulated input. Needs a separate driver install |

Many online games forbid automation, whichever method is used.

## Triggers

The longest gap between keys applies to sequences such as `gd`, like Neovim's `timeoutlen`. It is separate from a
trigger's `waitTimeoutMS`, which is how long a flow waits for the whole trigger.

## Per space

Two safety settings often depend on the app being automated, so a space can replace them:

- Stop on an unexpected window
- Click region

They are in the space's own settings, along with the apps it works in ([`onlyIn`](./node-structure.md#space)), its [overlay](./running.md#overlay), and whether its
[log](./running.md#logs) is cleared after every flow and [exported](./storage.md#space-files). The gear on the canvas opens them.

**Screen capture** sets how pictures are taken for images, text and pixels, each on its own. See [Capturing](./detection.md#capturing).

::: warning Ahead of the code
The settings of every space, behind the gear in the sidebar, only have the ones for the canvas so far. Any other that a space
doesn't set is off.
:::

A space uses the setting from here until it sets its own, which can also be "off". Its choices are saved in the space's
`overrides`.

**Include the log**, in the space's own settings too, is about its [exported files](./storage.md#space-files). It's on by default.
