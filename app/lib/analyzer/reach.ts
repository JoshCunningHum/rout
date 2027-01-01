import { isOn } from '~/lib/editor/groups'
import { isGuard, isTrigger, startingTriggers, type TriggerNode } from '~/lib/editor/triggers'
import type { CanvasNode, GraphEdge, SpaceGraph } from '~/types/space'

// What a flow can get to. See docs/design/pipeline.md, What counts as reachable.

// Where a wire or a Go to ends up.
export interface Port { id: string, handle: string }

export interface Flow {
  nodes: ReadonlyMap<string, CanvasNode>
  edges: readonly GraphEdge[]
  on: (id: string) => boolean
  // What an output leads to.
  next: (id: string, handle: string) => Port | undefined
  // The wires out of and into a node.
  out: (id: string) => readonly GraphEdge[]
  into: (id: string) => readonly GraphEdge[]
}

// With `all`, nodes that are off count too.
export function flowOf({ nodes, edges }: Pick<SpaceGraph, 'nodes' | 'edges'>, all = false): Flow {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const out = Map.groupBy(edges, edge => edge.source)
  const into = Map.groupBy(edges, edge => edge.target)
  const known = new Map<string, boolean>()
  return {
    nodes: byId,
    edges,
    on(id) {
      if (all) return true
      if (!known.has(id)) known.set(id, isOn(id, byId))
      return known.get(id)!
    },
    next(id, handle) {
      const edge = out.get(id)?.find(edge => edge.sourceHandle === handle)
      return edge && { id: edge.target, handle: edge.targetHandle }
    },
    out: id => out.get(id) ?? [],
    into: id => into.get(id) ?? []
  }
}

const keyOf = (...parts: string[]) => parts.join('\n')

// Everything the flows starting at these inputs get to. A flow that leaves a function goes on at the call
// that entered it. One that started inside the function ends there. `stop` is for nodes it can't pass.
export function follow(flow: Flow, starts: (Port | undefined)[], stop: (node: CanvasNode) => boolean = () => false) {
  const ports = new Map<string, Port>()
  const nodes = new Set<string>()

  // The same function is followed again for each input that a flow enters it by, since each can leave by
  // other outputs. `inside` says which one this is, and is empty for the flow that started it all.
  interface Place { inside: string, port: Port }
  const seen = new Set<string>()
  const callers = new Map<string, { inside: string, id: string }[]>()
  const exits = new Map<string, Set<string>>()
  const waiting: Place[] = []

  const visit = (inside: string, port: Port | undefined) => {
    if (port) waiting.push({ inside, port })
  }

  function enter(inside: string, id: string, functionId: string, point: string) {
    const entered = keyOf(functionId, point)
    if (!callers.has(entered)) {
      callers.set(entered, [])
      visit(entered, flow.next(functionId, point))
    }
    callers.get(entered)!.push({ inside, id })
    exits.get(entered)?.forEach(exit => visit(inside, flow.next(id, exit)))
  }

  function leave(inside: string, exit: string) {
    const known = exits.get(inside) ?? new Set()
    if (known.has(exit)) return
    exits.set(inside, known.add(exit))
    callers.get(inside)?.forEach(caller => visit(caller.inside, flow.next(caller.id, exit)))
  }

  starts.forEach(port => visit('', port))
  for (let place = waiting.pop(); place; place = waiting.pop()) {
    const { inside, port } = place
    const node = flow.nodes.get(port.id)
    const key = keyOf(inside, port.id, port.handle)
    if (!node || seen.has(key) || !flow.on(node.id)) continue
    seen.add(key)
    ports.set(keyOf(port.id, port.handle), port)
    nodes.add(node.id)
    if (stop(node)) continue

    if (node.kind === 'goTo') {
      visit(inside, node.target && { id: node.target.nodeId, handle: node.target.handleId })
    } else if (node.kind === 'function') {
      // An input is entered from outside, and an output from inside.
      const isExit = node.points.some(({ id, direction }) => id === port.handle && direction === 'out')
      if (isExit) leave(inside, port.handle)
      else enter(inside, node.id, node.id, port.handle)
    } else if (node.kind === 'functionCall') {
      nodes.add(node.functionId)
      enter(inside, node.id, node.functionId, port.handle)
    } else {
      flow.out(node.id).forEach(edge => visit(inside, { id: edge.target, handle: edge.targetHandle }))
    }
  }
  return { ports: [...ports.values()], nodes }
}

export interface Reach {
  // The triggers that can fire, from top to bottom.
  triggers: TriggerNode[]
  // What their flows get to, without the triggers and guards.
  ports: Port[]
  nodes: Set<string>
  // Whether a flow can get to a trigger through this guard.
  leads: (id: string) => boolean
}

export function reachOf(flow: Flow): Reach {
  // Goes on from the guards and triggers with nothing before them, so guards in a circle never count.
  const led = new Set([...flow.nodes.values()]
    .filter(node => (isGuard(node) || isTrigger(node)) && flow.on(node.id) && !flow.into(node.id).length)
    .map(({ id }) => id))
  for (const id of led) {
    if (isGuard(flow.nodes.get(id))) flow.out(id).forEach(({ target }) => flow.on(target) && led.add(target))
  }
  const leads = (id: string) => led.has(id)

  const triggers = startingTriggers(flow.nodes.values(), flow.edges).filter(({ id }) => leads(id))
  const { ports, nodes } = follow(flow, triggers.flatMap(({ id }) => flow.out(id).map(({ target, targetHandle }) => ({ id: target, handle: targetHandle }))))

  // The triggers and their guards. The set also goes over what is added on the way.
  const starts = new Set(triggers.map(({ id }) => id))
  for (const id of starts) {
    nodes.add(id)
    flow.into(id).forEach(({ source }) => leads(source) && starts.add(source))
  }
  return { triggers, ports, nodes, leads }
}
