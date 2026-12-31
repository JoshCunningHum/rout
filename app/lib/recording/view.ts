import { readPosition } from '~/lib/nodes/coordinates'
import { formulaText } from '~/lib/nodes/values'
import type { CanvasNode, GraphEdge, NodeOf, Value } from '~/types/space'
import type { MousePath, ScreenArea } from './paths'

// Where a node moves the mouse, to draw it over the app. Everything is in real pixels on the desktop.

interface Point { x: number, y: number }

export interface PathView {
  // What the app's window stands for: the screens that the points are on.
  frame: { left: number, top: number, width: number, height: number }
  line: Point[]
  clicks: Point[]
  // What can't be known before the script runs, if anything.
  note?: string
}

export type MovingNode = NodeOf<'drag'> | NodeOf<'moveMouse'>

export const isMoving = (node: CanvasNode | undefined): node is MovingNode => node?.kind === 'drag' || node?.kind === 'moveMouse'

interface Graph {
  nodes: ReadonlyMap<string, CanvasNode>
  edges: ReadonlyMap<string, GraphEdge>
  paths: ReadonlyMap<string, MousePath>
}

// Around points that aren't on a known screen, in pixels.
const MARGIN = 100

// Or why there is nothing to show. `screens` are the ones connected now.
export function pathView(node: MovingNode, graph: Graph, screens: ScreenArea[]): PathView | string {
  const path = graph.paths.get(node.pathId ?? '')
  const follows = node.motion === 'path'
  if (follows && !path) return 'This path was deleted'
  const place = path?.place
  const areas = place?.screens ?? screens
  const main = screens.find(({ name }) => name === 'main') ?? areas[0]
  let isGuess = false

  // Where the corner is that a position is measured from.
  function cornerOf(from: string): Point | undefined {
    if (from === 'desktop') return { x: 0, y: 0 }
    if (!from) {
      if (path?.origin.kind === 'window') return place?.corner ?? { x: 0, y: 0 }
      isGuess = true
      return { x: main?.left ?? 0, y: main?.top ?? 0 }
    }
    const screen = [...areas, ...screens].find(({ name }) => name === from)
    return screen && { x: screen.left, y: screen.top }
  }
  function pointOf(value: Value | undefined): Point | undefined {
    const known = value && readPosition(formulaText(value))
    const corner = known && cornerOf(known.from)
    return known && corner && { x: known.x + corner.x, y: known.y + corner.y }
  }

  let line: Point[]
  if (follows) {
    const corner = place?.corner ?? { x: 0, y: 0 }
    line = pointsOf(path!).map(({ x, y }) => ({ x: x + corner.x, y: y + corner.y }))
  } else {
    const to = pointOf(node.to)
    const from = node.kind === 'drag' ? pointOf(node.from) : undefined
    if (!to) return 'Where it goes is only known while the script runs'
    line = from ? [from, to] : [to]
  }

  // A drag clicks where it starts. After a move, it's whatever clicks before the mouse moves again.
  const clicks = node.kind === 'drag'
    ? (line.length > 1 ? [line[0]!] : [])
    : clicksAfter(node, graph).flatMap(click => formulaText(click.at) ? pointOf(click.at) ?? [] : line.at(-1)!)
  return {
    frame: frameOf([...line, ...clicks], areas),
    line,
    clicks,
    note: isGuess ? 'Measured from the window, shown from the corner of the main screen' : undefined
  }
}

// Points that repeat, while the mouse rests, are left out.
function pointsOf({ points }: MousePath): Point[] {
  const numbers = points.split(',').map(Number)
  const result: Point[] = []
  for (let index = 0; index < numbers.length; index += 2) {
    const point = { x: numbers[index]!, y: numbers[index + 1]! }
    const before = result.at(-1)
    if (before?.x !== point.x || before.y !== point.y) result.push(point)
  }
  return result
}

const STAYS = ['wait', 'pressKeys', 'typeText', 'scroll']

function clicksAfter(node: CanvasNode, { nodes, edges }: Graph): NodeOf<'click'>[] {
  const next = new Map([...edges.values()].filter(({ sourceHandle }) => sourceHandle === 'out').map(({ source, target }) => [source, target]))
  const clicks: NodeOf<'click'>[] = []
  const seen = new Set([node.id])
  for (let id = next.get(node.id); id && !seen.has(id); id = next.get(id)) {
    seen.add(id)
    const after = nodes.get(id)
    if (after?.kind === 'click') clicks.push(after)
    else if (!after || !STAYS.includes(after.kind)) break
  }
  return clicks
}

function frameOf(points: Point[], screens: ScreenArea[]): PathView['frame'] {
  const isOn = ({ left, top, width, height }: ScreenArea, { x, y }: Point) => x >= left && x < left + width && y >= top && y < top + height
  const used = screens.filter(screen => points.some(point => isOn(screen, point)))
  const outside = points.filter(point => !used.some(screen => isOn(screen, point)))
  const xs = [...used.flatMap(({ left, width }) => [left, left + width]), ...outside.flatMap(({ x }) => [x - MARGIN, x + MARGIN])]
  const ys = [...used.flatMap(({ top, height }) => [top, top + height]), ...outside.flatMap(({ y }) => [y - MARGIN, y + MARGIN])]
  const least = (numbers: number[]) => numbers.reduce((one, other) => Math.min(one, other))
  const most = (numbers: number[]) => numbers.reduce((one, other) => Math.max(one, other))
  const [left, top] = [least(xs), least(ys)]
  return { left, top, width: most(xs) - left, height: most(ys) - top }
}
