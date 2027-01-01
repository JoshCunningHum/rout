import { definitionOf, NODES } from '~/lib/nodes/registry'
import { upgradeNode } from '~/lib/spaces/upgrade'
import type { CanvasNode, GraphEdge } from '~/types/space'
import { getPath, setPath } from './paths'

// Nodes with the wires between them, for copy, paste and duplicate.
export interface Fragment {
  nodes: CanvasNode[]
  edges: GraphEdge[]
}

const FORMAT = 'rout/nodes'

// Wires to nodes outside the selection are left out.
export function pickFragment(nodes: Iterable<CanvasNode>, edges: Iterable<GraphEdge>, ids: Iterable<string>): Fragment {
  const picked = new Set(ids)
  return {
    nodes: [...nodes].filter(node => picked.has(node.id)),
    edges: [...edges].filter(edge => picked.has(edge.source) && picked.has(edge.target))
  }
}

// Picks the copies of parameters where a node sets one or saves to one.
function withParameters(node: CanvasNode, copies: ReadonlyMap<string, string>): CanvasNode {
  return definitionOf(node.kind).fields.filter(({ input }) => input === 'variable').reduce((changed, { path }) => {
    const copy = copies.get(String(getPath(changed, path)))
    return copy ? setPath(changed, path, copy) : changed
  }, node)
}

// A copy with new ids, moved by `offset`. Copies stay in their group, or in its copy when that's part of it. A Go to inside the copy follows the copied node. One that
// points outside keeps its target, unless `exists` says that node isn't in this space.
export function cloneFragment(
  { nodes, edges }: Fragment,
  offset: { x: number, y: number },
  exists: (id: string) => boolean
): Fragment {
  const ids = new Map(nodes.map(node => [node.id, crypto.randomUUID() as string]))
  const parameters = new Map(nodes.flatMap(node => node.kind === 'function' ? node.parameters ?? [] : []).map(({ id }) => [id, crypto.randomUUID() as string]))

  return {
    nodes: nodes.map((original) => {
      const node = withParameters(structuredClone(original), parameters)
      node.id = ids.get(original.id)!
      node.position = { x: original.position.x + offset.x, y: original.position.y + offset.y }
      if (node.parentId) {
        const copied = ids.get(node.parentId)
        if (copied) node.parentId = copied
        else if (!exists(node.parentId)) delete node.parentId
      }
      // A call follows a function that is copied with it.
      if (node.kind === 'functionCall') {
        node.functionId = ids.get(node.functionId) ?? node.functionId
        if (node.values) node.values = Object.fromEntries(Object.entries(node.values).map(([id, value]) => [parameters.get(id) ?? id, value]))
      }
      if (node.kind === 'function') node.parameters?.forEach(parameter => parameter.id = parameters.get(parameter.id)!)
      if (node.kind === 'goTo' && node.target) {
        const copied = ids.get(node.target.nodeId)
        if (copied) node.target.nodeId = copied
        else if (!exists(node.target.nodeId)) delete node.target
      }
      return node
    }),
    edges: edges.map(edge => ({
      ...edge,
      id: crypto.randomUUID(),
      source: ids.get(edge.source)!,
      target: ids.get(edge.target)!
    }))
  }
}

export function fragmentToText(fragment: Fragment): string {
  return JSON.stringify({ format: FORMAT, ...fragment })
}

// The clipboard can hold anything, so whatever isn't ours is ignored.
export function fragmentFromText(text: string): Fragment | null {
  if (!text.includes(FORMAT)) return null
  try {
    const data = JSON.parse(text)
    if (data?.format !== FORMAT || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) return null

    const nodes = (data.nodes as CanvasNode[]).filter(node =>
      typeof node?.id === 'string'
      && Object.hasOwn(NODES, node.kind)
      && Number.isFinite(node.position?.x)
      && Number.isFinite(node.position?.y)).map(upgradeNode)
    const ids = new Set(nodes.map(node => node.id))
    const edges = (data.edges as GraphEdge[]).filter(edge => ids.has(edge?.source) && ids.has(edge?.target))
    return nodes.length ? { nodes, edges } : null
  } catch {
    return null
  }
}
