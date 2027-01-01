import { FUNCTION_POINT } from '~/constants/nodes'
import { nodeInputs, nodeOutputs, type NodeOutput, type SummaryContext } from '~/lib/nodes/registry'
import type { ReadVariable } from '~/lib/nodes/variables'
import type { CanvasNode, FunctionNode, FunctionPoint, GraphEdge } from '~/types/space'
import { groupsAround, withContents } from './groups'

// Functions: boxes with points on their border. A point has an outer and an inner side, and a wire can
// only pass the border through one. See docs/design/node-structure.md, Functions.

type Nodes = ReadonlyMap<string, CanvasNode>
type End = 'source' | 'target'
interface Port { id: string, handle: string }

export function functionOf(id: string, nodes: Nodes): FunctionNode | undefined {
  const node = nodes.get(id)
  return node?.kind === 'function' ? node : undefined
}

// The function a node is in, also through groups. A function box itself lies outside of its own.
export function functionAround(id: string, nodes: Nodes): string | undefined {
  return groupsAround(id, nodes).find(group => functionOf(group, nodes))
}

// The function that nodes in this group are in.
export function functionFor(group: string | undefined, nodes: Nodes): string | undefined {
  return group && (functionOf(group, nodes) ? group : functionAround(group, nodes))
}

export function callsOf(functionId: string, nodes: Nodes): string[] {
  return [...nodes.values()].flatMap(node => node.kind === 'functionCall' && node.functionId === functionId ? node.id : [])
}

// Parameters

export const parametersOf = (node: CanvasNode | undefined): ReadVariable[] =>
  (node?.kind === 'function' && node.parameters?.map(parameter => ({ ...parameter, isParameter: true }))) || []

// What formulas in this node can read besides the variables of the space.
export const parametersAround = (id: string, nodes: Nodes): ReadVariable[] =>
  parametersOf(nodes.get(functionAround(id, nodes) ?? ''))

export const allParameters = (nodes: Nodes): ReadVariable[] => [...nodes.values()].flatMap(parametersOf)

// An input is entered from outside and goes on inside, and an output is the reverse.
const isInner = ({ direction }: FunctionPoint, end: End) => (direction === 'in') === (end === 'source')

// The function that this end of a wire is inside of. Both ends of a wire have to be in the same one.
export function scopeOf({ id, handle }: Port, end: End, nodes: Nodes): string | undefined {
  const point = functionOf(id, nodes)?.points.find(point => point.id === handle)
  return point && isInner(point, end) ? id : functionAround(id, nodes)
}

// What a node can be wired to from outside of it. Of a function box that's only one side of its points.
export function outerPorts(node: CanvasNode, context: SummaryContext): { inputs: NodeOutput[], outputs: NodeOutput[] } {
  if (node.kind !== 'function') return { inputs: nodeInputs(node, context), outputs: nodeOutputs(node, context) }
  return { inputs: pointsOf(node, 'in'), outputs: pointsOf(node, 'out') }
}

// From top to bottom.
export function pointsOf(node: FunctionNode, direction: FunctionPoint['direction']): FunctionPoint[] {
  return node.points.filter(point => point.direction === direction).sort((a, b) => a.offset - b.offset)
}

const sourceOf = (edge: GraphEdge): Port => ({ id: edge.source, handle: edge.sourceHandle })
const targetOf = (edge: GraphEdge): Port => ({ id: edge.target, handle: edge.targetHandle })
const same = (a: Port, b: Port) => a.id === b.id && a.handle === b.handle

// Whether a new wire makes sense. One that crosses a border does, since it gets a point. But the inner side
// of a point can't go outside, and the outer side can't go inside.
export function canWire(source: Port, target: Port, nodes: Nodes): boolean {
  const from = scopeOf(source, 'source', nodes)
  const to = scopeOf(target, 'target', nodes)
  if (from === to) return true
  return from !== source.id && to !== target.id && to !== source.id && from !== target.id
}

// Points

export function newPoint(points: FunctionPoint[], direction: FunctionPoint['direction'], offset = 50): FunctionPoint {
  const taken = new Set(points.filter(point => point.direction === direction).map(point => point.label))
  let label: string = direction
  for (let number = 2; taken.has(label); number++) label = `${direction} ${number}`
  return { id: crypto.randomUUID(), label, direction, offset }
}

// How high the box has to be for its points.
export function pointsHeight(node: FunctionNode): number {
  const most = Math.max(pointsOf(node, 'in').length, pointsOf(node, 'out').length)
  return FUNCTION_POINT.top + Math.max(0, most - 1) * FUNCTION_POINT.gap + FUNCTION_POINT.bottom
}

// How far each point is from the top of the box, in px. Offsets are a share of a height that changes, so
// points that would end up too close make room for each other.
export function pointTops(node: FunctionNode, height: number): Map<string, number> {
  const { top, bottom, gap } = FUNCTION_POINT
  return new Map((['in', 'out'] as const).flatMap((direction) => {
    const points = pointsOf(node, direction)
    let last = top - gap
    return points.map((point, index) => {
      const lowest = height - bottom - (points.length - 1 - index) * gap
      last = Math.max(last + gap, Math.min(point.offset / 100 * height, lowest))
      return [point.id, last] as const
    })
  }))
}

// What can be where

// Whether running this function can end up in the other one.
function reaches(from: string, to: string, nodes: Nodes, seen = new Set<string>()): boolean {
  if (from === to) return true
  if (seen.has(from)) return false
  seen.add(from)
  return [...withContents([from], nodes)].some((id) => {
    const node = nodes.get(id)
    return node?.kind === 'functionCall' && reaches(node.functionId, to, nodes, seen)
  })
}

// The functions that a call in this group can use without the function around it calling itself.
export function callable(group: string | undefined, nodes: Nodes): FunctionNode[] {
  const around = functionFor(group, nodes)
  return [...nodes.keys()].flatMap(id => functionOf(id, nodes) ?? []).filter(({ id }) => !around || !reaches(id, around, nodes))
}

// Whether these nodes may go in a group. No function goes in another one, and none may call itself.
export function canJoin(ids: Iterable<string>, group: string | undefined, nodes: Nodes): boolean {
  const around = functionFor(group, nodes)
  return !around || [...withContents(ids, nodes)].every((id) => {
    const node = nodes.get(id)!
    return node.kind !== 'function' && (node.kind !== 'functionCall' || !reaches(node.functionId, around, nodes))
  })
}

// Whether these nodes can become a function.
export function canBeFunction(ids: Iterable<string>, nodes: Nodes): boolean {
  return [...withContents(ids, nodes)].every(id => !functionOf(id, nodes) && !functionAround(id, nodes))
}

// What is wrong between this node and others, one line each.
export function linkProblems(node: CanvasNode, nodes: Nodes): string[] {
  if (node.kind === 'functionCall') {
    if (!functionOf(node.functionId, nodes)) return ['This function was deleted']
    const around = functionAround(node.id, nodes)
    return around && reaches(node.functionId, around, nodes) ? ['This makes the function call itself'] : []
  }
  if (node.kind !== 'goTo' || !node.target || !nodes.has(node.target.nodeId)) return []
  const target = { id: node.target.nodeId, handle: node.target.handleId }
  return scopeOf(target, 'target', nodes) === functionAround(node.id, nodes) ? [] : ['The target is on the other side of a function\'s border']
}

// After a change

// Fixes the wires in `nodes` and `edges` after a change: removes the ones on points that are gone, joins
// both halves of a wire that doesn't cross a border anymore, and splits the ones that now do. `offsetOf`
// is how far down a node lies along a box, in percent.
export function routeWires(
  before: Nodes,
  { nodes, edges }: { nodes: Map<string, CanvasNode>, edges: Map<string, GraphEdge> },
  offsetOf: (functionId: string, nodeId: string) => number
) {
  const all = () => [...edges.values()]

  // Points that are gone

  const hasPoint = ({ id, handle }: Port, end: End) => {
    const node = nodes.get(id)
    if (node?.kind === 'function') return node.points.some(point => point.id === handle)
    if (node?.kind !== 'functionCall') return true
    const direction = end === 'target' ? 'in' : 'out'
    return !!functionOf(node.functionId, nodes)?.points.some(point => point.id === handle && point.direction === direction)
  }
  for (const edge of all()) {
    if (!hasPoint(sourceOf(edge), 'source') || !hasPoint(targetOf(edge), 'target')) edges.delete(edge.id)
  }
  for (const node of nodes.values()) {
    if (node.kind !== 'goTo' || !node.target) continue
    const { nodeId, handleId } = node.target
    if (!nodes.has(nodeId) || !hasPoint({ id: nodeId, handle: handleId }, 'target')) nodes.set(node.id, { ...node, target: undefined })
  }

  const isWired = (port: Port) => all().some(edge => same(sourceOf(edge), port) || same(targetOf(edge), port))
  // Whether a call has a wire on this point.
  const isCalled = ({ id, handle }: Port) => [...nodes.values()].some(node =>
    node.kind === 'functionCall' && node.functionId === id && isWired({ id: node.id, handle }))

  // Joining

  // The point this end is on, when the other end is on the wrong side for it. After ungrouping, any side is.
  function strayPoint(edge: GraphEdge, end: End): FunctionPoint | undefined {
    const [here, there] = end === 'source' ? [sourceOf(edge), targetOf(edge)] : [targetOf(edge), sourceOf(edge)]
    const point = (functionOf(here.id, nodes) ?? (nodes.has(here.id) ? undefined : functionOf(here.id, before)))
      ?.points.find(({ id }) => id === here.handle)
    if (!point || !nodes.has(here.id)) return point
    const isInside = scopeOf(there, end === 'source' ? 'target' : 'source', nodes) === here.id
    return isInner(point, end) === isInside ? undefined : point
  }
  const into = (port: Port) => all().filter(edge => same(targetOf(edge), port))
  const outOf = (port: Port) => all().find(edge => same(sourceOf(edge), port))
  const retarget = ({ stacked: _, ...edge }: GraphEdge, { id, handle }: Port) =>
    edges.set(edge.id, { ...edge, target: id, targetHandle: handle })

  // Each round removes a wire or takes one off a point. The limit is only for damaged files.
  for (let rounds = 2 * edges.size; rounds > 0; rounds--) {
    const entering = all().find(edge => strayPoint(edge, 'target'))
    if (entering) {
      const port = targetOf(entering)
      const next = outOf(port)
      if (next && next !== entering) retarget(entering, targetOf(next))
      else edges.delete(entering.id)
      // Without its other half it leads nowhere, but a call can still come in here.
      if (next && !into(port).length && !isCalled(port)) edges.delete(next.id)
      continue
    }
    const leaving = all().find(edge => strayPoint(edge, 'source'))
    if (!leaving) break
    into(sourceOf(leaving)).forEach(edge => retarget(edge, targetOf(leaving)))
    edges.delete(leaving.id)
  }

  // Splitting

  const isUnused = (port: Port) => !isWired(port) && !isCalled(port)

  // The point of a function that leads to `target`. Wires to the same place share one.
  function pointTo(functionId: string, direction: FunctionPoint['direction'], target: Port, inside: string): Port {
    const node = functionOf(functionId, nodes)!
    const points = pointsOf(node, direction)
    const portOf = ({ id }: FunctionPoint): Port => ({ id: functionId, handle: id })

    const shared = points.find((point) => {
      const next = outOf(portOf(point))
      return next && same(targetOf(next), target)
    })
    if (shared) return portOf(shared)

    const unused = points.find(point => isUnused(portOf(point)))
    const point = unused ?? newPoint(node.points, direction, offsetOf(functionId, inside))
    if (!unused) {
      nodes.set(functionId, { ...node, points: [...node.points, point] })
    } else if (!functionOf(functionId, before)) {
      // The first point of a new function hasn't been placed by anyone yet.
      const placed = { ...unused, offset: offsetOf(functionId, inside) }
      nodes.set(functionId, { ...node, points: node.points.map(other => other === unused ? placed : other) })
    }
    const id = crypto.randomUUID()
    edges.set(id, { id, source: functionId, sourceHandle: point.id, target: target.id, targetHandle: target.handle })
    return portOf(point)
  }

  for (const edge of all()) {
    const from = scopeOf(sourceOf(edge), 'source', nodes)
    const to = scopeOf(targetOf(edge), 'target', nodes)
    if (from === to) continue
    let target = targetOf(edge)
    if (to) target = pointTo(to, 'in', target, target.id)
    if (from) target = pointTo(from, 'out', target, edge.source)
    retarget(edge, target)
  }
}
