import type { PickBox, Point, Shot } from './geometry'

// What a field asks the picker for, and what comes back. Rust passes both on, and only reads `on`.

export interface PickGoal {
  kind: 'position' | 'region' | 'color'
  // The area the field has now, to start from.
  current?: { box: PickBox, from: string }
}

// `from` is as in lib/picker/geometry.ts, MeasuredFrom. `on` is which screen, and which of its windows, a position is on, by
// their place in the setup. `corner` is the top left of that window, measured like the position.
export type Picked
  = | { kind: 'position', x: number, y: number, from: string, color: string, on?: { screen: number, window: number, corner: Point } }
    | { kind: 'region', box: PickBox, from: string }
    | { kind: 'color', color: string }

// What the app gets. `shot` is of a picture that was saved, and `problem` says why it wasn't.
export interface PickAnswer {
  picked: Picked | null
  shot: Shot | null
  problem: string | null
}

export interface PickerSetup {
  goal: PickGoal
  shots: Shot[]
  // The width and height of the second picture: the screen behind a single window. Null when the screens
  // themselves were captured.
  backdrop: [number, number] | null
}
