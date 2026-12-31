import { FUNCTION_POINT, FUNCTION_SIZE, GROUP_SPACE, NODE_SIZE } from '~/constants/nodes'
import type { SummaryContext } from '~/lib/nodes/registry'
import type { CanvasNode, FunctionNode, GroupNode } from '~/types/space'
import { pointsHeight } from './functions'
import { nodeHeight, stackOf, type Box, type StackLinks } from './stacks'

// Groups: boxes that tidy the canvas. Functions are boxes too, with points on the border (functions.ts),
// and everything here is the same for them. A node says which group it's in with `parentId`, and every
// position is on the canvas itself, not inside the group. See docs/design/node-structure.md, Groups.

type Nodes = ReadonlyMap<string, CanvasNode>
interface Point { x: number, y: number }

export type BoxNode = GroupNode | FunctionNode

export function isBox(node: CanvasNode | undefined): node is BoxNode {
  return node?.kind === 'group' || node?.kind === 'function'
}

// From the group around a node to the outermost one. A damaged file could hold a loop, so none comes twice.
export function groupsAround(id: string, nodes: Nodes): string[] {
  const found = new Set<string>()
  for (let up = nodes.get(id)?.parentId; up && nodes.has(up) && !found.has(up); up = nodes.get(up)!.parentId) found.add(up)
  return [...found]
}

// Whether a group is `outer` or somewhere inside it. No group at all is the whole canvas.
export function isWithin(group: string | undefined, outer: string | undefined, nodes: Nodes): boolean {
  if (group === outer || !outer) return true
  return !!group && groupsAround(group, nodes).includes(outer)
}

// These nodes and everything inside them. With `links`, whole stacks too, from top to bottom, since a
// stack moves as one.
export function withContents(ids: Iterable<string>, nodes: Nodes, links?: StackLinks): Set<string> {
  const inside = Map.groupBy(nodes.values(), node => node.parentId)
  const whole = (id: string) => links ? stackOf(id, links) : [id]
  const all = new Set([...ids].filter(id => nodes.has(id)).flatMap(whole))
  // Also goes over what is added on the way.
  for (const id of all) {
    for (const node of inside.get(id) ?? []) whole(node.id).forEach(each => all.add(each))
  }
  return all
}

// The ones that aren't inside another one of them.
export function outermost(ids: Iterable<string>, nodes: Nodes): CanvasNode[] {
  const all = new Set(ids)
  return [...all].flatMap(id => nodes.get(id) ?? []).filter(node => !groupsAround(node.id, nodes).some(group => all.has(group)))
}

// The innermost group that holds all of them.
export function sharedGroup(items: CanvasNode[], nodes: Nodes): string | undefined {
  const [first, ...rest] = items.map(node => groupsAround(node.id, nodes))
  return first?.find(group => rest.every(groups => groups.includes(group)))
}

// Off when any group around it is off, and for a call, when its function is.
export function isOn(id: string, nodes: Nodes): boolean {
  const node = nodes.get(id)
  if (node?.kind === 'functionCall' && nodes.has(node.functionId) && !isOn(node.functionId, nodes)) return false
  return [id, ...groupsAround(id, nodes)].every(each => nodes.get(each)?.enabled ?? true)
}

export function inGroup(node: CanvasNode, parentId: string | undefined): CanvasNode {
  const { parentId: _, ...rest } = node
  return (parentId ? { ...rest, parentId } : rest) as CanvasNode
}

export function boundsOf(boxes: Box[]): Box {
  const x = Math.min(...boxes.map(box => box.x))
  const y = Math.min(...boxes.map(box => box.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map(box => box.x + box.width)) - x,
    height: Math.max(...boxes.map(box => box.y + box.height)) - y
  }
}

export function nodeBox(node: CanvasNode, { x, y }: Point, context: SummaryContext): Box {
  return node.kind === 'comment'
    ? { x, y, ...node.size }
    : { x, y, width: NODE_SIZE.width, height: nodeHeight(node, context) }
}

// The box of each group, from the inside out. It fits what's inside, and is at least the size that was
// set with the handles. `at` is where each node is drawn, and for a group where that size starts.
export function groupBoxes(nodes: Nodes, at: (id: string) => Point, context: SummaryContext): Map<string, Box> {
  const inside = Map.groupBy([...nodes.values()], node => node.parentId)
  const boxes = new Map<string, Box>()
  const started = new Set<string>()

  function measure(group: BoxNode): Box {
    const done = boxes.get(group.id)
    if (done) return done
    started.add(group.id)
    const contents = (inside.get(group.id) ?? [])
      // A group that contains itself, in a damaged file.
      .filter(node => boxes.has(node.id) || !started.has(node.id))
      .map(node => isBox(node) ? measure(node) : nodeBox(node, at(node.id), context))
    const set = group.size ? [{ ...at(group.id), ...group.size }] : []
    const box = contents.length || set.length
      ? boundsOf([...(contents.length ? [around(boundsOf(contents), group)] : []), ...set])
      : { ...at(group.id), ...(group.kind === 'function' ? FUNCTION_SIZE : { width: NODE_SIZE.width, height: NODE_SIZE.title }) }
    boxes.set(group.id, group.kind === 'function' ? { ...box, height: Math.max(box.height, pointsHeight(group)) } : box)
    return boxes.get(group.id)!
  }

  for (const node of nodes.values()) if (isBox(node)) measure(node)
  return boxes
}

// A function also needs room for the names of its points.
function around({ x, y, width, height }: Box, group: BoxNode): Box {
  const { padding, title } = GROUP_SPACE
  const side = (direction: 'in' | 'out') =>
    padding + (group.kind === 'function' && group.points.some(point => point.direction === direction) ? FUNCTION_POINT.side : 0)
  const [left, right] = [side('in'), side('out')]
  return { x: x - left, y: y - padding - title, width: width + left + right, height: height + 2 * padding + title }
}

// The innermost group at a point.
export function groupAt({ x, y }: Point, boxes: ReadonlyMap<string, Box>, nodes: Nodes, allowed: (id: string) => boolean = () => true): string | undefined {
  return [...boxes]
    .filter(([id, box]) => x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height && allowed(id))
    .map(([id]) => ({ id, depth: groupsAround(id, nodes).length }))
    .sort((a, b) => b.depth - a.depth)[0]?.id
}

// How far to move a box so it's next to the other one, past its nearest edge. Nothing when they don't touch.
export function moveOutside(box: Box, other: Box): Point {
  const gap = GROUP_SPACE.padding
  const [right, bottom] = [other.x + other.width, other.y + other.height]
  if (box.x >= right || box.y >= bottom || box.x + box.width <= other.x || box.y + box.height <= other.y) return { x: 0, y: 0 }
  return [
    { x: right + gap - box.x, y: 0 },
    { x: other.x - gap - box.width - box.x, y: 0 },
    { x: 0, y: bottom + gap - box.y },
    { x: 0, y: other.y - gap - box.height - box.y }
  ].reduce((best, by) => Math.abs(by.x + by.y) < Math.abs(best.x + best.y) ? by : best)
}
