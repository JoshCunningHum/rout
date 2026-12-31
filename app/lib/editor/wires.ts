import type { Box, Point } from './stacks'

// The shape of a wire: level and upright lines with rounded corners. It leaves an output to the right, enters an
// input from the left, and takes the shortest way that doesn't cross a node.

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
// Nothing of a wire comes closer to a node than this.
const CLEAR = 6
// With less room between two nodes, there is no turn between them.
const NARROW = 16
// What a turn counts for, in px, so a wire with fewer turns wins over one that is only a little shorter.
const TURN = 20
// How far around the ends other nodes matter, and how many ways to turn and to pass are tried.
const AREA = 600
const COLUMNS = 5
const LANES = 14

interface Wall { left: number, top: number, right: number, bottom: number }

const crosses = (a: Point, b: Point, wall: Wall) =>
  Math.max(a.x, b.x) > wall.left && Math.min(a.x, b.x) < wall.right && Math.max(a.y, b.y) > wall.top && Math.min(a.y, b.y) < wall.bottom

const lengthOf = (points: Point[]) => points.slice(1).reduce((sum, { x, y }, index) => sum + Math.abs(x - points[index]!.x) + Math.abs(y - points[index]!.y), 0)

// Without points that are the same as the one before, or on the way to the next one.
function tidy(points: Point[]): Point[] {
  const result: Point[] = []
  for (const point of points) {
    const [before, last] = [result.at(-2), result.at(-1)]
    if (last && last.x === point.x && last.y === point.y) continue
    if (before && last && ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))) result.pop()
    result.push(point)
  }
  return result
}

const nearest = (values: number[], to: number, count: number) =>
  [...new Set(values)].sort((a, b) => Math.abs(a - to) - Math.abs(b - to)).slice(0, count)

export function wirePoints({ sourceX, sourceY, targetX, targetY }: WireEnds, boxes: readonly Box[]): Point[] {
  const [start, end] = [{ x: sourceX, y: sourceY }, { x: targetX, y: targetY }]
  // A wire touches the nodes at its own ends. A point can be drawn a little outside of its node.
  const isAt = (y: number, box: Box) => y >= box.y && y <= box.y + box.height
  const isSource = (box: Box) => Math.abs(box.x + box.width - sourceX) <= CLEAR && isAt(sourceY, box)
  const isTarget = (box: Box) => Math.abs(box.x - targetX) <= CLEAR && isAt(targetY, box)
  const [left, right] = [Math.min(sourceX, targetX) - AREA, Math.max(sourceX, targetX) + AREA]
  const [top, bottom] = [Math.min(sourceY, targetY) - AREA, Math.max(sourceY, targetY) + AREA]
  const walls = boxes
    .filter(({ x, y, width, height }) => x < right && x + width > left && y < bottom && y + height > top)
    .map(box => ({
      left: box.x - CLEAR, top: box.y - CLEAR, right: box.x + box.width + CLEAR, bottom: box.y + box.height + CLEAR,
      isSource: isSource(box), isTarget: isTarget(box)
    }))

  // Between the two nodes, with one upright line.
  const room = targetX - sourceX
  const between = (x: number) => [start, { x, y: sourceY }, { x, y: targetY }, end]
  const others = walls.filter(wall => !wall.isSource && !wall.isTarget)
  if (room >= 0 && (room >= NARROW || sourceY === targetY)) {
    const sides = others.flatMap(wall => [wall.left - MARGIN + CLEAR, wall.right + MARGIN - CLEAR])
    const middle = sourceX + room / 2
    const columns = [middle, ...nearest([sourceX + REACH, targetX - REACH, ...sides].filter(x => x > sourceX + NARROW / 2 && x < targetX - NARROW / 2), middle, 2 * COLUMNS)]
    for (const x of columns) {
      const points = between(x)
      if (!others.some(wall => points.slice(1).some((point, index) => crosses(points[index]!, point, wall)))) return tidy(points)
    }
  }

  // Otherwise out, along a lane, and back in.
  const [out, back] = [sourceX + REACH, targetX - REACH]
  const outs = nearest([out, ...walls.flatMap(wall => [wall.left, wall.right + MARGIN - CLEAR]).filter(x => x > out)], out, COLUMNS)
  const backs = nearest([back, ...walls.flatMap(wall => [wall.left - MARGIN + CLEAR, wall.right]).filter(x => x < back)], back, COLUMNS)
  const lanes = nearest(walls.flatMap(wall => [wall.top - MARGIN + CLEAR, wall.bottom + MARGIN - CLEAR]), (sourceY + targetY) / 2, LANES)
  // Past everything, so there is a way when the nodes are close together.
  if (walls.length) lanes.push(Math.min(...walls.map(wall => wall.top)) - MARGIN, Math.max(...walls.map(wall => wall.bottom)) + MARGIN)

  let best: { points: Point[], cost: number } | undefined
  for (const outX of outs) {
    for (const backX of backs) {
      // At the height of an end, it would run back over itself.
      for (const lane of backX > outX ? [sourceY, targetY, ...lanes] : lanes) {
        const points = [start, { x: outX, y: sourceY }, { x: outX, y: lane }, { x: backX, y: lane }, { x: backX, y: targetY }, end]
        const cost = lengthOf(points) + TURN * tidy(points).length
        if (best && cost >= best.cost) continue
        const isBlocked = walls.some(wall => points.slice(1).some((point, index) =>
          !(index === 0 && wall.isSource) && !(index === 4 && wall.isTarget) && crosses(points[index]!, point, wall)))
        if (!isBlocked) best = { points, cost }
      }
    }
  }
  if (best) return tidy(best.points)

  // There is no way around, such as with nodes on top of each other.
  if (room >= NARROW) return tidy(between(sourceX + room / 2))
  const lane = (sourceY + targetY) / 2
  return tidy([start, { x: out, y: sourceY }, { x: out, y: lane }, { x: back, y: lane }, { x: back, y: targetY }, end])
}

export function wirePath(ends: WireEnds, boxes: readonly Box[]): string {
  const points = wirePoints(ends, boxes)
  const parts = points.map((point, index) => {
    const [before, after] = [points[index - 1], points[index + 1]]
    if (!before) return `M${point.x} ${point.y}`
    if (!after) return `L${point.x} ${point.y}`
    const far = (other: Point) => Math.abs(other.x - point.x) + Math.abs(other.y - point.y)
    const size = Math.min(CORNER, far(before) / 2, far(after) / 2)
    const towards = (other: Point) => `${point.x + Math.sign(other.x - point.x) * size} ${point.y + Math.sign(other.y - point.y) * size}`
    return `L${towards(before)}Q${point.x} ${point.y} ${towards(after)}`
  })
  return parts.join('')
}
