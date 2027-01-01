import { isFind } from '~/lib/nodes/sought'
import type { CanvasNode, GraphEdge, SpaceGraph } from '~/types/space'

// Which triggers start a flow. The others are in the middle of one, which waits there. See
// docs/design/node-structure.md, Triggers.

export type TriggerNode = Extract<CanvasNode, { waitTimeoutMS: number, kind: `trigger${string}` }>

export const isTrigger = (node: CanvasNode): node is TriggerNode => node.kind.startsWith('trigger')

// What can decide whether a trigger works. A Find node in front of one keeps looking in the background.
export const isGuard = (node: CanvasNode | undefined) => node?.kind === 'if' || node?.kind === 'switch' || (!!node && isFind(node))

// From top to bottom, as on the canvas. `at` is where a node is drawn.
export function startingTriggers(
  nodes: Iterable<CanvasNode>,
  edges: Iterable<GraphEdge>,
  at: (node: CanvasNode) => { x: number, y: number } = node => node.position
): TriggerNode[] {
  const byId = new Map([...nodes].map(node => [node.id, node]))
  const before = new Map<string, string[]>()
  const lead = (from: string, to: string) => before.set(to, [...(before.get(to) ?? []), from])
  for (const { source, target } of edges) lead(source, target)
  for (const node of byId.values()) {
    if (node.kind === 'goTo' && node.target) lead(node.id, node.target.nodeId)
  }

  // Everything that leads here, however far back, has to be a guard.
  function starts(id: string) {
    const found = new Set(before.get(id))
    for (const other of found) {
      if (!isGuard(byId.get(other))) return false
      // A set also goes through what is added on the way, and each node only once.
      before.get(other)?.forEach(id => found.add(id))
    }
    return true
  }

  return [...byId.values()]
    .filter(node => isTrigger(node))
    .filter(({ id }) => starts(id))
    .map(node => ({ node, ...at(node) }))
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map(({ node }) => node)
}

export function countTriggers({ nodes, edges }: SpaceGraph): number {
  return startingTriggers(nodes, edges).length
}
