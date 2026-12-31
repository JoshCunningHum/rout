import { getBezierPath, getSmoothStepPath, Position } from '@xyflow/vue'
import type { Box } from './stacks'

// The shape of a wire. Forward it's a curve. Going back, a curve would loop through its own nodes, so it
// goes around them with square turns instead.

export interface WireEnds {
  // At the output.
  sourceX: number
  sourceY: number
  // At the input.
  targetX: number
  targetY: number
}

// How far a wire goes out before it turns, and how far it stays away from the nodes it passes.
const REACH = 20
const MARGIN = 14
const CORNER = 10

// The height nearest to `y` where a level line passes above, below or between the boxes.
export function freeLane(y: number, boxes: Pick<Box, 'y' | 'height'>[]): number {
  const taken: { top: number, bottom: number }[] = []
  const spans = boxes.map(box => ({ top: box.y - MARGIN, bottom: box.y + box.height + MARGIN })).sort((a, b) => a.top - b.top)
  for (const span of spans) {
    const last = taken.at(-1)
    if (last && span.top < last.bottom) last.bottom = Math.max(last.bottom, span.bottom)
    else taken.push(span)
  }
  const around = taken.find(({ top, bottom }) => y > top && y < bottom)
  if (!around) return y
  return y - around.top < around.bottom - y ? around.top : around.bottom
}

// `boxes` is only asked for when a wire goes back.
export function wirePath(ends: WireEnds, boxes: () => Box[]): string {
  const { sourceX, sourceY, targetX, targetY } = ends
  const sides = { sourcePosition: Position.Right, targetPosition: Position.Left }
  if (targetX >= sourceX) return getBezierPath({ ...ends, ...sides })[0]

  const inTheWay = boxes().filter(({ x, width }) => x < sourceX + REACH && x + width > targetX - REACH)
  const centerY = freeLane((sourceY + targetY) / 2, inTheWay)
  return getSmoothStepPath({ ...ends, ...sides, centerY, offset: REACH, borderRadius: CORNER })[0]
}
