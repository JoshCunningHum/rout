import { GRAPH_VERSION } from '~/constants/nodes'
import { draft } from '~/lib/nodes/values'
import type { CanvasNode, SpaceGraph } from '~/types/space'

// Graphs from older versions of rout, in the form they have now.

type Fields = Record<string, unknown>

// Version 1 could only look for one image or text, and version 2 for one pixel. The output was called `found`, so what it looked for
// gets that id, and the wires stay connected. Time triggers had a plain number.
export function upgradeNode(node: CanvasNode): CanvasNode {
  const old = node as unknown as Fields
  if (old.kind === 'detectImage' && !('images' in old)) {
    const { screenshotId, target, tolerance, ...rest } = old
    return { ...rest, images: [{ id: 'found', ...(screenshotId !== undefined && { screenshotId }), ...(target !== undefined && { target }), tolerance }] } as unknown as CanvasNode
  }
  if (old.kind === 'detectText' && !('texts' in old)) {
    const { text, ...rest } = old
    return { ...rest, texts: [{ id: 'found', ...(text !== undefined && { text }) }] } as unknown as CanvasNode
  }
  if (old.kind === 'detectPixel' && !('pixels' in old)) {
    const { color, tolerance, ...rest } = old
    return { ...rest, where: 'point', pixels: [{ id: 'found', color, tolerance }] } as unknown as CanvasNode
  }
  if (old.kind === 'triggerTime') {
    const schedule = old.schedule as { every?: Fields } | undefined
    const amount = schedule?.every?.amount
    if (typeof amount === 'number') return { ...old, schedule: { ...schedule, every: { ...schedule!.every, amount: draft(String(amount)) } } } as unknown as CanvasNode
  }
  return node
}

export function upgradeGraph(graph: SpaceGraph): SpaceGraph {
  return graph.version < GRAPH_VERSION ? { ...graph, version: GRAPH_VERSION, nodes: graph.nodes.map(upgradeNode) } : graph
}
