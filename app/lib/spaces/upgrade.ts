import { GRAPH_VERSION } from '~/constants/nodes'
import type { CanvasNode, SpaceGraph } from '~/types/space'

// Graphs from older versions of rout, in the form they have now.

type Fields = Record<string, unknown>

// Version 1 could only look for one image or text. Its output was called `found`, so what it looked for gets that id, and the
// wires stay connected.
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
  return node
}

export function upgradeGraph(graph: SpaceGraph): SpaceGraph {
  return graph.version === 1 ? { ...graph, version: GRAPH_VERSION, nodes: graph.nodes.map(upgradeNode) } : graph
}
