import type { Origin } from '~/types/space'

// How the mouse moved, for the `path` motion. See docs/design/actions.md, Path format.

// In real pixels on the desktop.
export interface ScreenArea {
  // As formulas call it.
  name: string
  left: number
  top: number
  width: number
  height: number
}

export interface MousePath {
  id: string
  // What the points are measured from.
  origin: Origin
  // Points per second.
  rate: number
  // `x1,y1,x2,y2`, evenly spaced in time.
  points: string
  // Where it was recorded, only to show it. Missing for the first paths.
  place?: { corner: { x: number, y: number }, screens: ScreenArea[] }
}

export const PATH_RATE = 500

export interface PathPoint {
  time: number
  x: number
  y: number
}

// Straight lines between what was measured, with a point every 2 ms. `corner` is where the origin is.
export function pathOf(measured: PathPoint[], corner: { x: number, y: number }, origin: Origin, screens: ScreenArea[] = []): MousePath {
  const start = measured[0]!.time
  const last = measured.length - 1
  const count = Math.max(1, Math.round((measured[last]!.time - start) * PATH_RATE / 1000) + 1)
  const points: number[] = []
  let next = 0
  for (let index = 0; index < count; index++) {
    // Always ends where the mouse did.
    const time = index === count - 1 ? Infinity : start + index * 1000 / PATH_RATE
    while (next < last && measured[next]!.time < time) next++
    const to = measured[next]!
    const from = measured[Math.max(0, next - 1)]!
    const share = to.time > from.time ? Math.min(1, (time - from.time) / (to.time - from.time)) : 1
    points.push(Math.round(from.x + (to.x - from.x) * share - corner.x), Math.round(from.y + (to.y - from.y) * share - corner.y))
  }
  return { id: crypto.randomUUID(), origin, rate: PATH_RATE, points: points.join(), place: { corner: { x: corner.x, y: corner.y }, screens } }
}

// `1.2 s, 640 px`
export function pathText({ rate, points }: Pick<MousePath, 'rate' | 'points'>): string {
  const numbers = points.split(',').map(Number)
  let length = 0
  for (let index = 2; index < numbers.length; index += 2) {
    length += Math.hypot(numbers[index]! - numbers[index - 2]!, numbers[index + 1]! - numbers[index - 1]!)
  }
  return `${((numbers.length / 2 - 1) / rate).toFixed(1)} s, ${Math.round(length)} px`
}
