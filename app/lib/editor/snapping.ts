import { GRID } from '~/constants/nodes'
import type { Box, Point } from './stacks'

// Where something that is dragged lands: in line with something else, or on the grid. All in canvas px.

// A line through what lines up. An `x` guide goes from top to bottom.
export interface Guide {
  axis: 'x' | 'y'
  at: number
  from: number
  to: number
}

export interface SnapOptions {
  grid: boolean
  lineUp: boolean
  // How close something has to be to line up with it.
  reach: number
}

// The two ends of a wire, of which only one moves.
export interface Ends {
  mine: Point
  theirs: Point
}

// The smallest move up or down that makes one of these wires straight.
export function level(ends: readonly Ends[], reach: number): Ends | undefined {
  const far = ({ mine, theirs }: Ends) => Math.abs(theirs.y - mine.y)
  return ends.filter(one => far(one) <= reach).toSorted((a, b) => far(a) - far(b))[0]
}

const AXES = {
  x: { start: 'x', size: 'width', across: 'y', length: 'height' },
  y: { start: 'y', size: 'height', across: 'x', length: 'width' }
} as const

// The smallest box around all of these.
export function around(boxes: readonly Box[]): Box {
  const [x, y] = [Math.min(...boxes.map(box => box.x)), Math.min(...boxes.map(box => box.y))]
  return {
    x,
    y,
    width: Math.max(...boxes.map(box => box.x + box.width)) - x,
    height: Math.max(...boxes.map(box => box.y + box.height)) - y
  }
}

function lineUp(box: Box, others: readonly Box[], axis: 'x' | 'y', reach: number): { by: number, guide: Guide } | undefined {
  const { start, size, across, length } = AXES[axis]
  const edges = (one: Box) => [one[start], one[start] + one[size]]
  const center = (one: Box) => one[start] + one[size] / 2
  let best: { by: number, far: number, guide: Guide } | undefined
  for (const other of others) {
    const pairs = [...edges(box).flatMap(mine => edges(other).map(theirs => [mine, theirs] as const)), [center(box), center(other)] as const]
    // Of several that are as close, the nearest one counts.
    const far = Math.max(0, other[across] - box[across] - box[length], box[across] - other[across] - other[length])
    for (const [mine, theirs] of pairs) {
      const by = theirs - mine
      if (Math.abs(by) > reach) continue
      if (best && (Math.abs(by) > Math.abs(best.by) || (Math.abs(by) === Math.abs(best.by) && far >= best.far))) continue
      best = {
        by,
        far,
        guide: {
          axis,
          at: theirs,
          from: Math.min(box[across], other[across]),
          to: Math.max(box[across] + box[length], other[across] + other[length])
        }
      }
    }
  }
  return best
}

export const levelGuide = ({ mine, theirs }: Ends, byX = 0): Guide =>
  ({ axis: 'y', at: theirs.y, from: Math.min(mine.x + byX, theirs.x), to: Math.max(mine.x + byX, theirs.x) })

// How far to move the box from where the mouse has it. Each direction snaps by itself. `ends` are those of its wires, and come
// before everything else.
export function snap(box: Box, others: readonly Box[], options: SnapOptions, ends: readonly Ends[] = []): { x: number, y: number, guides: Guide[] } {
  const straight = level(ends, options.reach)
  const found = { x: options.lineUp ? lineUp(box, others, 'x', options.reach) : undefined, y: options.lineUp && !straight ? lineUp(box, others, 'y', options.reach) : undefined }
  const toGrid = (at: number) => options.grid ? Math.round(at / GRID) * GRID - at : 0
  const by = { x: found.x?.by ?? toGrid(box.x), y: straight ? straight.theirs.y - straight.mine.y : found.y?.by ?? toGrid(box.y) }
  // The line goes along to where the box ends up in the other direction.
  const moved = { ...box, x: box.x + by.x, y: box.y + by.y }
  const guides = [found.x, found.y].flatMap((one) => {
    if (!one) return []
    const { across, length } = AXES[one.guide.axis]
    const isFirst = one.guide.from === box[across]
    const isLast = one.guide.to === box[across] + box[length]
    return [{ ...one.guide, from: isFirst ? moved[across] : one.guide.from, to: isLast ? moved[across] + box[length] : one.guide.to }]
  })
  return { ...by, guides: straight ? [...guides, levelGuide(straight, by.x)] : guides }
}
