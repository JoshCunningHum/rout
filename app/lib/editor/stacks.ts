import { NODE_SIZE } from '~/constants/nodes'
import { definitionOf, nodeInputs, nodeOutputs, type SummaryContext } from '~/lib/nodes/registry'
import type { CanvasNode, GraphEdge } from '~/types/space'
import type { Change } from './history'

// Stacks: chains of nodes drawn as one block. They are ordinary edges with `stacked` on.
// See docs/design/node-structure.md, Stacks.

type Nodes = ReadonlyMap<string, CanvasNode>
type Edges = ReadonlyMap<string, GraphEdge>

export interface Point { x: number, y: number }
export interface Box extends Point { width: number, height: number }

// A place to drop: on top of `lower`, under `upper`, or between both.
export interface Seam { upper?: string, lower?: string }

// The stacked edge above and below each node. Edges to a missing node are skipped.
export interface StackLinks { above: Map<string, GraphEdge>, below: Map<string, GraphEdge> }

export function stackLinks(nodes: Nodes, edges: Edges): StackLinks {
  const stacked = [...edges.values()].filter(edge => edge.stacked && nodes.has(edge.source) && nodes.has(edge.target))
  return {
    above: new Map(stacked.map(edge => [edge.target, edge])),
    below: new Map(stacked.map(edge => [edge.source, edge]))
  }
}

// The ids of the whole stack, from top to bottom. A loose node is a stack of one. A damaged file could
// hold a loop, so no node is visited twice.
export function stackOf(id: string, { above, below }: StackLinks): string[] {
  const seen = new Set([id])
  let first = id
  for (let up = above.get(first)?.source; up && !seen.has(up); up = above.get(first)?.source) seen.add(first = up)

  const ids = new Set([first])
  for (let down = below.get(first)?.target; down && !ids.has(down); down = below.get(down)?.target) ids.add(down)
  return [...ids]
}

// The points of a call come from its function, which is in the context.
const firstInput = (node: CanvasNode, context: SummaryContext) => nodeInputs(node, context)[0]?.id
const firstOutput = (node: CanvasNode, context: SummaryContext) => nodeOutputs(node, context)[0]?.id

// Comments have no points, and those of a function box are on its border.
const canStack = (node: CanvasNode) => node.kind !== 'function'
// A trigger does have an input, for guards, but starts its stack. The body of a Loop has to get back to its input.
const goesBelow = (node: CanvasNode, context: SummaryContext) =>
  !!firstInput(node, context) && definitionOf(node.kind).category !== 'trigger' && node.kind !== 'loop'

// Inside a stack, a point is hidden when it's the only one on its side. One that has other wires stays.
export function hiddenPoints(node: CanvasNode, { above, below }: StackLinks, edges: Edges, context: SummaryContext) {
  const entry = above.get(node.id)
  return {
    input: !!entry && nodeInputs(node, context).length === 1 && ![...edges.values()].some(edge => edge.target === node.id && edge !== entry),
    output: below.has(node.id) && nodeOutputs(node, context).length === 1
  }
}

// `ids` is the whole dropped stack, from top to bottom.
export function canDrop(ids: string[], { upper, lower }: Seam, nodes: Nodes, context: SummaryContext): boolean {
  const joins = [...(upper ? [[upper, ids[0]]] : []), ...(lower ? [[ids.at(-1), lower]] : [])]
  return joins.length > 0 && joins.every(([from, to]) => {
    const [source, target] = [nodes.get(from ?? ''), nodes.get(to ?? '')]
    return !!source && !!target
      && !(ids.includes(source.id) && ids.includes(target.id))
      && canStack(source) && canStack(target) && !!firstOutput(source, context) && goesBelow(target, context)
  })
}

// Points only have a name when there are several on one side, and on a call, where they are what the function asks for.
export const namesPoints = (node: CanvasNode, count: number) => count > 1 || (node.kind === 'functionCall' && count > 0)

// Matches what CanvasNode.vue draws.
export function nodeHeight(node: CanvasNode, context: SummaryContext): number {
  const points = Math.max(nodeInputs(node, context).length, nodeOutputs(node, context).length)
  const rows = (definitionOf(node.kind).summary(node as never, context) ? 1 : 0) + (namesPoints(node, points) ? points : 0)
  return NODE_SIZE.title + (rows ? rows * NODE_SIZE.row + NODE_SIZE.end : 0)
}

// Where a point is on the node, from its top left. Nothing when it doesn't have that point. The points of a function are in
// functions.ts.
export function pointOn(node: CanvasNode, type: 'source' | 'target', handleId: string, context: SummaryContext): Point | undefined {
  const points = type === 'source' ? nodeOutputs(node, context) : nodeInputs(node, context)
  const index = points.findIndex(({ id }) => id === handleId)
  if (index < 0) return
  const x = type === 'source' ? NODE_SIZE.width : 0
  if (!namesPoints(node, points.length)) return { x, y: NODE_SIZE.title / 2 }
  const above = definitionOf(node.kind).summary(node as never, context) ? 1 : 0
  return { x, y: NODE_SIZE.title + (above + index + 0.5) * NODE_SIZE.row }
}

// Where each node is drawn. The first node's position places a stack, and the others follow below it, so
// their own saved positions don't count.
export function drawnPositions(nodes: Nodes, links: StackLinks, context: SummaryContext): Map<string, Point> {
  const positions = new Map([...nodes].map(([id, { position }]) => [id, position]))
  for (const first of links.below.keys()) {
    if (links.above.has(first)) continue
    const { x, y } = nodes.get(first)!.position
    let top = y
    for (const id of stackOf(first, links)) {
      positions.set(id, { x, y: top })
      top += nodeHeight(nodes.get(id)!, context)
    }
  }
  return positions
}

// How far the dragged box has to be over a stack, so that getting close to it isn't enough.
const OVERLAP = 10

// The place for a box dragged over one of the other stacks, if any: the one nearest to the mouse, at
// `mouseY`. The size of what is dragged doesn't matter then, which can be a tall stack itself.
// `stacks` has the boxes of each stack, from top to bottom.
export function findSeam(dragged: Box, mouseY: number, stacks: (Box & { id: string })[][], allowed: (seam: Seam) => boolean): Seam | null {
  let best: Seam | null = null
  let nearest = Infinity
  const consider = (y: number, seam: Seam) => {
    const distance = Math.abs(mouseY - y)
    if (distance >= nearest || !allowed(seam)) return
    best = seam
    nearest = distance
  }

  for (const boxes of stacks) {
    const [first, last] = [boxes[0]!, boxes.at(-1)!]
    const bottom = last.y + last.height
    const over = Math.min(dragged.y + dragged.height, bottom) - Math.max(dragged.y, first.y)
    if (over < OVERLAP || Math.abs(first.x - dragged.x) > first.width / 2) continue
    consider(first.y, { lower: first.id })
    consider(bottom, { upper: last.id })
    boxes.slice(1).forEach((box, index) => consider(box.y, { upper: boxes[index]!.id, lower: box.id }))
  }
  return best
}

// The wires after dropping the stack `ids`. It's joined at the first output and the first input, and in between two nodes at
// the points that those were joined at. The dropped stack takes over the target's wires on that point, which then replace
// its own. In between, its own wires there go. Wires on other points stay.
export function dropChanges(ids: string[], { upper, lower }: Seam, nodes: Nodes, edges: Edges, context: SummaryContext): Change[] {
  const first = nodes.get(ids[0]!)!
  const last = nodes.get(ids.at(-1)!)!
  const all = [...edges.values()]
  const after = new Map(edges)

  const split = upper && lower ? all.find(edge => edge.stacked && edge.source === upper && edge.target === lower) : undefined
  const input = firstInput(first, context)
  const output = firstOutput(last, context)
  const upperOutput = upper && (split?.sourceHandle ?? firstOutput(nodes.get(upper)!, context))
  const lowerInput = lower && (split?.targetHandle ?? firstInput(nodes.get(lower)!, context))

  const into = (id: string, handle?: string) => all.filter(edge => edge.target === id && edge.targetHandle === handle)
  const outOf = (id: string, handle?: string) => all.filter(edge => edge.source === id && edge.sourceHandle === handle)
  const drop = (list: GraphEdge[]) => list.forEach(edge => after.delete(edge.id))

  function join(source: string, sourceHandle: string, target: string, targetHandle: string) {
    const wired = outOf(source, sourceHandle).find(edge => edge.target === target)
    const id = wired?.id ?? crypto.randomUUID()
    after.set(id, { id, source, sourceHandle, target, targetHandle, stacked: true })
  }

  if (upper) drop(into(first.id, input))
  if (lower) drop(outOf(last.id, output))

  if (upper && lower) {
    drop(outOf(upper, upperOutput))
  } else if (lower) {
    const taken = into(lower, lowerInput).filter(edge => edge.source !== last.id)
    if (taken.length) drop(into(first.id, input))
    drop(taken)
    if (input) taken.forEach(edge => after.set(edge.id, { ...edge, target: first.id, targetHandle: input }))
  } else if (upper) {
    const taken = outOf(upper, upperOutput).filter(edge => edge.target !== first.id)
    if (taken.length) drop(outOf(last.id, output))
    drop(taken)
    if (output) taken.forEach(edge => after.set(edge.id, { ...edge, source: last.id, sourceHandle: output }))
  }

  if (upper) join(upper, upperOutput!, first.id, input!)
  if (lower) join(last.id, output!, lower, lowerInput!)

  return [...new Set([...edges.keys(), ...after.keys()])]
    .filter(id => edges.get(id) !== after.get(id))
    .map(id => ({ target: 'edge', id, before: edges.get(id), after: after.get(id) }))
}
