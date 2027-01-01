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
const hasInput = (node: CanvasNode, context: SummaryContext) => nodeInputs(node, context).length === 1
// A trigger does have an input, for guards, but starts its stack.
const goesBelow = (node: CanvasNode, context: SummaryContext) => hasInput(node, context) && definitionOf(node.kind).category !== 'trigger'
const hasOutput = (node: CanvasNode, context: SummaryContext) => nodeOutputs(node, context).length === 1

// Nodes with several outputs, comments and functions stay loose. So does a call, unless its function has one input and one output.
export function canStack(node: CanvasNode, context: SummaryContext): boolean {
  if (node.kind === 'function') return false
  if (node.kind === 'functionCall') return hasInput(node, context) && hasOutput(node, context)
  return nodeOutputs(node, context).length <= 1 && (hasInput(node, context) || hasOutput(node, context))
}

// Takes calls out of their stacks when their function got other points. The wires stay.
export function splitCalls(nodes: Nodes, edges: Map<string, GraphEdge>, context: SummaryContext) {
  const isLoose = (id: string) => {
    const node = nodes.get(id)
    return node?.kind === 'functionCall' && !canStack(node, context)
  }
  for (const { stacked, ...edge } of edges.values()) {
    if (stacked && (isLoose(edge.source) || isLoose(edge.target))) edges.set(edge.id, edge)
  }
}

// `ids` is the whole dropped stack, from top to bottom.
export function canDrop(ids: string[], { upper, lower }: Seam, nodes: Nodes, context: SummaryContext): boolean {
  const joins = [...(upper ? [[upper, ids[0]]] : []), ...(lower ? [[ids.at(-1), lower]] : [])]
  return joins.length > 0 && joins.every(([from, to]) => {
    const [source, target] = [nodes.get(from ?? ''), nodes.get(to ?? '')]
    return !!source && !!target
      && !(ids.includes(source.id) && ids.includes(target.id))
      && canStack(source, context) && canStack(target, context) && hasOutput(source, context) && goesBelow(target, context)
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

// The wires after dropping the stack `ids`. The dropped stack takes over the target's wires, which then
// replace its own. In between, all of its own wires go.
export function dropChanges(ids: string[], { upper, lower }: Seam, nodes: Nodes, edges: Edges, context: SummaryContext): Change[] {
  const first = nodes.get(ids[0]!)!
  const last = nodes.get(ids.at(-1)!)!
  const all = [...edges.values()]
  const after = new Map(edges)

  const into = (id: string) => all.filter(edge => edge.target === id)
  const outOf = (id: string) => all.filter(edge => edge.source === id)
  const drop = (list: GraphEdge[]) => list.forEach(edge => after.delete(edge.id))

  function join(source: CanvasNode, target: CanvasNode) {
    const wired = all.find(edge => edge.source === source.id && edge.target === target.id)
    const id = wired?.id ?? crypto.randomUUID()
    after.set(id, {
      id,
      source: source.id,
      sourceHandle: nodeOutputs(source, context)[0]!.id,
      target: target.id,
      targetHandle: nodeInputs(target, context)[0]!.id,
      stacked: true
    })
  }

  if (upper) drop(into(first.id))
  if (lower) drop(outOf(last.id))

  if (upper && lower) {
    drop(outOf(upper))
  } else if (lower) {
    const taken = into(lower).filter(edge => edge.source !== last.id)
    if (taken.length) drop(into(first.id))
    drop(taken)
    if (hasInput(first, context)) {
      const targetHandle = nodeInputs(first, context)[0]!.id
      taken.forEach(edge => after.set(edge.id, { ...edge, target: first.id, targetHandle }))
    }
  } else if (upper) {
    const taken = outOf(upper).filter(edge => edge.target !== first.id)
    if (taken.length) drop(outOf(last.id))
    drop(taken)
    if (hasOutput(last, context)) {
      const sourceHandle = nodeOutputs(last, context)[0]!.id
      taken.forEach(edge => after.set(edge.id, { ...edge, source: last.id, sourceHandle }))
    }
  }

  if (upper) join(nodes.get(upper)!, first)
  if (lower) join(last, nodes.get(lower)!)

  return [...new Set([...edges.keys(), ...after.keys()])]
    .filter(id => edges.get(id) !== after.get(id))
    .map(id => ({ target: 'edge', id, before: edges.get(id), after: after.get(id) }))
}
