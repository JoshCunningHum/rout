import { computed, shallowReactive } from 'vue'
import { BREAK_GAP, FUNCTION_SIZE, GRAPH_VERSION, NODE_SIZE } from '~/constants/nodes'
import { renameInFormulas } from '~/lib/analyzer/values'
import { cloneFragment, pickFragment, type Fragment } from '~/lib/editor/clipboard'
import { allParameters, canBeFunction, canJoin, canWire, functionAround, functionOf, newPoint, outerPorts, routeWires } from '~/lib/editor/functions'
import { boundsOf, groupBoxes, groupsAround, inGroup, isBox, isWithin, moveOutside, nodeBox, outermost, sharedGroup, withContents } from '~/lib/editor/groups'
import { setPath } from '~/lib/editor/paths'
import { HISTORY_LIMIT, invert, mergeChanges, type Change, type HistoryEntry } from '~/lib/editor/history'
import { canDrop, drawnPositions, dropChanges, hiddenPoints, nodeHeight, stackLinks, stackOf, type Box, type Seam } from '~/lib/editor/stacks'
import { withPlainCases } from '~/lib/nodes/conditions'
import { createNode, nodeInputs, nodeOutputs, nodeTitle, type SummaryContext } from '~/lib/nodes/registry'
import { variableProblems } from '~/lib/nodes/validation'
import { setupsOf, withSetups, type Screenshot } from '~/lib/nodes/detection'
import { isDetection, soughtIn } from '~/lib/nodes/sought'
import { picturesOf, screenshotIdsOf, withPictures } from '~/lib/nodes/pictures'
import type { MousePath } from '~/lib/recording/paths'
import { newVariable } from '~/lib/nodes/variables'
import type { CanvasNode, FunctionNode, FunctionPoint, GraphEdge, NodeKind, NodeOf, SpaceGraph, SpaceOverrides, Value, Variable, WindowMatch } from '~/types/space'

// Owns the open graph. Every change goes through commit(), which records it for undo and saves it.
// It knows nothing about Vue Flow, so it can be tested without a browser.

export type Connection = Omit<GraphEdge, 'id'>

// A point a wire was dragged from.
export interface WireEnd {
  type: 'source' | 'target'
  nodeId: string
  handleId: string
}

interface Point {
  x: number
  y: number
}

interface CommitOptions {
  // Joins the previous entry when it has the same key: typing in one field, or nudging.
  mergeKey?: string
  // How long after the last change it can still join, in ms. Without it, until seal().
  mergeWithin?: number
}

interface EditorOptions {
  save: (graph: SpaceGraph) => Promise<void>
  screenshots?: Screenshot[]
  saveScreenshot?: (screenshot: Screenshot) => Promise<void>
  deleteScreenshots?: (ids: string[]) => Promise<void>
  paths?: MousePath[]
  savePaths?: (paths: MousePath[]) => Promise<void>
  deletePaths?: (ids: string[]) => Promise<void>
  saveDelay?: number
}

export type SpaceEditor = ReturnType<typeof useSpaceEditor>

export function useSpaceEditor(graph: SpaceGraph, {
  save,
  screenshots = [],
  saveScreenshot = async () => {},
  deleteScreenshots = async () => {},
  paths = [],
  savePaths = async () => {},
  deletePaths = async () => {},
  saveDelay = 500
}: EditorOptions) {
  // Items are never changed in place: every change replaces the item and its map.
  const state = shallowReactive({
    nodes: new Map(graph.nodes.map(node => [node.id, withPlainCases(node)])),
    edges: new Map(graph.edges.map(edge => [edge.id, edge])),
    variables: new Map(graph.variables.map(variable => [variable.id, variable])),
    onlyIn: graph.onlyIn,
    overrides: graph.overrides,
    // Not part of the history: undo brings back the id of an older one, so all of them stay until close().
    screenshots: new Map(screenshots.map(screenshot => [screenshot.id, screenshot])),
    // The same goes for how the mouse moved in recordings.
    paths: new Map(paths.map(path => [path.id, path])),
    undoStack: [] as HistoryEntry[],
    redoStack: [] as HistoryEntry[],
    saveError: null as string | null
  })

  const summaryContext: SummaryContext = {
    variableName: id => state.variables.get(id)?.name ?? ownerOf(id)?.parameters?.find(parameter => parameter.id === id)?.name,
    nodeTitle(id) {
      const node = state.nodes.get(id)
      return node && nodeTitle(node, summaryContext)
    },
    functionOf: id => functionOf(id, state.nodes)
  }

  // Stacks. Inside one, only the first node's own position counts, so everything reads `positions`.

  const links = computed(() => stackLinks(state.nodes, state.edges))
  const drawn = computed(() => drawnPositions(state.nodes, links.value, summaryContext))

  // A group is where its box is, which depends on what's inside.
  const boxes = computed(() => groupBoxes(state.nodes, id => drawn.value.get(id)!, summaryContext))
  const positions = computed(() => new Map<string, Point>([...drawn.value, ...boxes.value]))

  // Saving

  let dirty = false
  const unsavedScreenshots: Screenshot[] = []
  const unsavedPaths: MousePath[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let saving = Promise.resolve()

  function toGraph(): SpaceGraph {
    return {
      version: GRAPH_VERSION,
      variables: [...state.variables.values()],
      nodes: [...state.nodes.values()],
      edges: [...state.edges.values()],
      ...(state.onlyIn && { onlyIn: state.onlyIn }),
      ...(state.overrides && { overrides: state.overrides })
    }
  }

  function scheduleSave() {
    dirty = true
    clearTimeout(timer)
    timer = setTimeout(flush, saveDelay)
  }

  // Saves now if anything changed. Saves run one after another, so an older one can't land last.
  function flush(): Promise<void> {
    clearTimeout(timer)
    saving = saving.then(async () => {
      if (!dirty) return
      dirty = false
      try {
        // Before the nodes that use them.
        while (unsavedScreenshots.length) {
          await saveScreenshot(unsavedScreenshots[0]!)
          unsavedScreenshots.shift()
        }
        if (unsavedPaths.length) {
          const added = [...unsavedPaths]
          await savePaths(added)
          unsavedPaths.splice(0, added.length)
        }
        await save(toGraph())
        state.saveError = null
      } catch (error) {
        // Still unsaved: the next change or flush tries again.
        dirty = true
        state.saveError = error instanceof Error ? error.message : String(error)
      }
    })
    return saving
  }

  // Saves, and deletes the screenshots and paths that no node uses anymore. Undo can't bring those back after this.
  async function close() {
    await flush()
    if (state.saveError) return
    const used = new Set([...state.nodes.values()].flatMap(node => ['pathId' in node ? node.pathId : undefined, ...screenshotIdsOf(node)]))
    const unused = (kept: ReadonlyMap<string, unknown>) => [...kept.keys()].filter(id => !used.has(id))
    try {
      const [oldScreenshots, oldPaths] = [unused(state.screenshots), unused(state.paths)]
      if (oldScreenshots.length) {
        await deleteScreenshots(oldScreenshots)
        state.screenshots = new Map([...state.screenshots].filter(([id]) => used.has(id)))
      }
      if (oldPaths.length) {
        await deletePaths(oldPaths)
        state.paths = new Map([...state.paths].filter(([id]) => used.has(id)))
      }
    } catch (error) {
      // The next time the space closes tries again.
      console.error('Unused screenshots and paths were not deleted:', error)
    }
  }

  // History

  function apply(changes: Change[]) {
    const next = {
      node: new Map(state.nodes),
      edge: new Map(state.edges),
      variable: new Map(state.variables)
    }
    for (const change of changes) {
      if (change.target === 'onlyIn') {
        state.onlyIn = change.after
        continue
      }
      if (change.target === 'overrides') {
        state.overrides = change.after
        continue
      }
      const items = next[change.target] as Map<string, unknown>
      if (change.after) items.set(change.id, change.after)
      else items.delete(change.id)
    }
    state.nodes = next.node
    state.edges = next.edge
    state.variables = next.variable
    scheduleSave()
  }

  function commit(label: string, changes: Change[], { mergeKey, mergeWithin = Infinity }: CommitOptions = {}) {
    if (!changes.length) return
    // Settling can split stacks too.
    changes = placeSplits(settleFunctions(dropEmptyGroups(placeSplits(changes))))
    if (!changes.length) return
    apply(changes)

    const at = Date.now()
    const last = state.undoStack.at(-1)
    if (last && mergeKey && last.mergeKey === mergeKey && at - last.at <= mergeWithin) {
      const merged = { ...last, at, changes: mergeChanges(last.changes, changes) }
      state.undoStack = [...state.undoStack.slice(0, -1), merged]
    } else {
      state.undoStack = [...state.undoStack, { label, changes, mergeKey, at }].slice(-HISTORY_LIMIT)
    }
    state.redoStack = []
  }

  // Ends the current entry, so the next change starts a new one. For when a field loses focus.
  function seal() {
    const last = state.undoStack.at(-1)
    if (last?.mergeKey) state.undoStack = [...state.undoStack.slice(0, -1), { ...last, mergeKey: undefined }]
  }

  function undo() {
    const entry = state.undoStack.at(-1)
    if (!entry) return
    state.undoStack = state.undoStack.slice(0, -1)
    // Without its key, so an edit after a redo doesn't join it.
    state.redoStack = [...state.redoStack, { ...entry, mergeKey: undefined }]
    apply(invert(entry.changes))
  }

  function redo() {
    const entry = state.redoStack.at(-1)
    if (!entry) return
    state.redoStack = state.redoStack.slice(0, -1)
    state.undoStack = [...state.undoStack, entry]
    apply(entry.changes)
  }

  // When a stack splits, the first node of the lower part stays where it was drawn.
  function placeSplits(changes: Change[]): Change[] {
    const placed = new Map(changes.flatMap(change => change.target === 'node' ? [[change.id, change] as const] : []))
    for (const change of changes) {
      if (change.target !== 'edge' || !change.before?.stacked || change.after?.stacked) continue
      const node = state.nodes.get(change.before.target)
      const position = node && positions.value.get(node.id)
      if (!position) continue
      const other = placed.get(node.id)
      // Removed, or placed already.
      if (other && (!other.after || other.after.position !== node.position)) continue
      placed.set(node.id, { target: 'node', id: node.id, before: node, after: { ...(other?.after ?? node), position } })
    }
    return [...changes.filter(change => change.target !== 'node'), ...placed.values()]
  }

  // A group goes with the last node in it, and so can the group around it.
  function dropEmptyGroups(changes: Change[]): Change[] {
    const nodes = new Map(state.nodes)
    for (const change of changes) {
      if (change.target !== 'node') continue
      if (change.after) nodes.set(change.id, change.after)
      else nodes.delete(change.id)
    }

    const dropped = new Set<string>()
    for (let found = true; found;) {
      const used = new Set([...nodes.values()].map(node => node.parentId))
      const empty = [...nodes.values()].filter(node => node.kind === 'group' && !used.has(node.id))
      found = empty.length > 0
      for (const { id } of empty) {
        dropped.add(id)
        nodes.delete(id)
      }
    }
    if (!dropped.size) return changes
    return [
      ...changes.filter(change => change.target !== 'node' || !dropped.has(change.id)),
      ...existing(dropped).map((node): Change => ({ target: 'node', id: node.id, before: node }))
    ]
  }

  // Wires only pass the border of a function through a point, whatever the change did.
  function settleFunctions(changes: Change[]): Change[] {
    const nodes = new Map(state.nodes)
    const edges = new Map(state.edges)
    for (const change of changes) {
      if (change.target !== 'node' && change.target !== 'edge') continue
      const items = (change.target === 'node' ? nodes : edges) as Map<string, unknown>
      if (change.after) items.set(change.id, change.after)
      else items.delete(change.id)
    }
    const usesFunctions = (map: ReadonlyMap<string, CanvasNode>) => [...map.values()].some(({ kind }) => kind === 'function' || kind === 'functionCall')
    if (!usesFunctions(state.nodes) && !usesFunctions(nodes)) return changes

    // One that loses its last node stays as it was.
    const used = new Set([...nodes.values()].map(node => node.parentId))
    const wasUsed = new Set([...state.nodes.values()].map(node => node.parentId))
    for (const node of nodes.values()) {
      if (node.kind !== 'function' || node.size || used.has(node.id) || !wasUsed.has(node.id)) continue
      const { x, y, width, height } = boxes.value.get(node.id)!
      nodes.set(node.id, { ...node, position: { x, y }, size: { width, height } })
    }

    // Only worked out when a point is added.
    let layout: { at: Map<string, Point>, boxes: Map<string, Box> } | undefined
    routeWires(state.nodes, { nodes, edges }, (functionId, nodeId) => {
      if (!layout) {
        const at = drawnPositions(nodes, stackLinks(nodes, edges), summaryContext)
        layout = { at, boxes: groupBoxes(nodes, id => at.get(id)!, summaryContext) }
      }
      const { y, height } = layout.boxes.get(functionId)!
      return shareOf(layout.at.get(nodeId)!.y + NODE_SIZE.title / 2 - y, height)
    })

    const diff = <Target extends 'node' | 'edge', Item>(target: Target, before: ReadonlyMap<string, Item>, after: ReadonlyMap<string, Item>) =>
      [...new Set([...before.keys(), ...after.keys()])]
        .filter(id => before.get(id) !== after.get(id))
        .map(id => ({ target, id, before: before.get(id), after: after.get(id) }))
    return [
      ...changes.filter(change => change.target !== 'node' && change.target !== 'edge'),
      ...diff('node', state.nodes, nodes) as Change[],
      ...diff('edge', state.edges, edges) as Change[]
    ]
  }

  // In percent, for the offset of a point.
  function shareOf(top: number, height: number) {
    return Math.round(Math.max(0, Math.min(100, top / height * 100)) * 10) / 10
  }

  // Building changes

  function existing(ids: Iterable<string>): CanvasNode[] {
    return [...new Set(ids)].flatMap(id => state.nodes.get(id) ?? [])
  }

  function nodeChange(before: CanvasNode, after: CanvasNode): Change {
    return { target: 'node', id: before.id, before, after }
  }

  function edgeRemovals(matches: (edge: GraphEdge) => boolean): Change[] {
    return [...state.edges.values()]
      .filter(matches)
      .map(edge => ({ target: 'edge', id: edge.id, before: edge }))
  }

  // `Function 1`, or the first free one after it. A copy of `Heal` becomes `Heal 2`.
  function freeName(taken: Set<string | undefined>, name = 'Function 1'): string {
    if (!taken.has(name)) return name
    const [, base, number] = /^(.*?)(?: (\d+))?$/.exec(name)!
    let next = Number(number ?? 1) + 1
    while (taken.has(`${base} ${next}`)) next++
    return `${base} ${next}`
  }

  function functionNames() {
    return new Set([...state.nodes.values()].filter(node => node.kind === 'function').map(node => node.label))
  }

  function insert(label: string, { nodes, edges }: Fragment): string[] {
    const names = functionNames()
    nodes = nodes.map((node) => {
      // Copied from another space, which has the screenshot.
      if (isDetection(node)) {
        node = withSetups(node, setupsOf(node).map(setup => state.screenshots.has(setup.screenshotId ?? '') ? setup : {}))
      }
      // The same goes for the pictures of positions, and for a path.
      node = withPictures(node, id => state.screenshots.has(id) ? id : undefined)
      if ('pathId' in node && node.pathId && !state.paths.has(node.pathId)) {
        const { pathId, pathFromCursor, ...rest } = node
        return { ...rest, motion: rest.motion === 'path' ? 'jump' : rest.motion } as CanvasNode
      }
      if (node.kind !== 'function') return node
      const name = freeName(names, node.label)
      names.add(name)
      return { ...node, label: name }
    })
    commit(label, [
      ...nodes.map((node): Change => ({ target: 'node', id: node.id, after: node })),
      ...edges.map((edge): Change => ({ target: 'edge', id: edge.id, after: edge }))
    ])
    const added = new Set(nodes.map(node => node.id))
    return nodes.filter(node => !added.has(node.parentId ?? '')).map(node => node.id)
  }

  function plural(verb: string, nodes: CanvasNode[]) {
    return nodes.length === 1 ? `${verb} ${nodeTitle(nodes[0]!, summaryContext)}` : `${verb} ${nodes.length} nodes`
  }

  // Operations

  // With `from`, the node is wired to that point, in place of the wire `replaces`. `into` is the group
  // it goes in, and `functionId` is for a call.
  function add(kind: NodeKind, position: Point, from?: WireEnd, replaces?: string, into?: string, functionId = ''): string {
    let node = createNode(kind, position)
    if (node.kind === 'functionCall') node.functionId = functionId
    if (node.kind === 'function') node = { ...node, label: freeName(functionNames()), size: { ...FUNCTION_SIZE } }
    if (into && canJoin([node.id], into, new Map([...state.nodes, [node.id, node]]))) node = inGroup(node, into)
    const changes: Change[] = [{ target: 'node', id: node.id, after: node }]

    const ports = outerPorts(node, summaryContext)
    const handle = (from?.type === 'source' ? ports.inputs : ports.outputs)[0]?.id
    if (from && handle && state.nodes.has(from.nodeId)) changes.push(...wireChanges(from, { nodeId: node.id, handleId: handle }, replaces))

    commit(plural('Add', [node]), changes)
    return node.id
  }

  // What was recorded, from first to last, as one stack. The rest is the same as in add().
  function addRecording(recorded: CanvasNode[], paths: MousePath[], position: Point, from?: WireEnd, replaces?: string, into?: string): string[] {
    const allowed = into && canJoin(recorded.map(({ id }) => id), into, new Map([...state.nodes, ...recorded.map(node => [node.id, node] as const)])) ? into : undefined
    const nodes = recorded.map(node => inGroup({ ...node, position }, allowed))
    const [first, last] = [nodes[0], nodes.at(-1)]
    if (!first || !last) return []

    state.paths = new Map([...state.paths, ...paths.map(path => [path.id, path] as const)])
    unsavedPaths.push(...paths)
    commit(nodes.length === 1 ? 'Record' : `Record ${nodes.length} nodes`, [
      ...nodes.map((node): Change => ({ target: 'node', id: node.id, after: node })),
      ...nodes.slice(1).map((node, index): Change => {
        const edge = { id: crypto.randomUUID(), source: nodes[index]!.id, sourceHandle: 'out', target: node.id, targetHandle: 'in', stacked: true }
        return { target: 'edge', id: edge.id, after: edge }
      }),
      ...(from && state.nodes.has(from.nodeId)
        ? wireChanges(from, from.type === 'source' ? { nodeId: first.id, handleId: 'in' } : { nodeId: last.id, handleId: 'out' }, replaces)
        : [])
    ])
    return nodes.map(({ id }) => id)
  }

  // A new wire between two points. An output holds one wire, so an older one on it goes.
  function wireChanges(from: WireEnd, to: { nodeId: string, handleId: string }, replaces?: string): Change[] {
    const [source, target] = from.type === 'source' ? [from, to] : [to, from]
    const id = crypto.randomUUID()
    return [
      ...edgeRemovals(edge => edge.id === replaces || (edge.source === source.nodeId && edge.sourceHandle === source.handleId)),
      { target: 'edge', id, after: { id, source: source.nodeId, sourceHandle: source.handleId, target: target.nodeId, targetHandle: target.handleId } }
    ]
  }

  // Removes nodes with their wires and everything inside a group, and any other wires given, as one step.
  function remove(nodeIds: Iterable<string>, edgeIds: Iterable<string> = []) {
    const nodes = existing(withContents(nodeIds, state.nodes))
    const removed = new Set(nodes.map(node => node.id))
    const wires = new Set(edgeIds)

    // A Go to pointing at a removed node loses its target.
    const orphans = [...state.nodes.values()].flatMap((node) => {
      if (node.kind !== 'goTo' || removed.has(node.id) || !node.target || !removed.has(node.target.nodeId)) return []
      return nodeChange(node, { ...node, target: undefined })
    })

    commit(nodes.length ? plural('Delete', outermost(removed, state.nodes)) : 'Delete wire', [
      ...nodes.map((node): Change => ({ target: 'node', id: node.id, before: node })),
      ...edgeRemovals(edge => wires.has(edge.id) || removed.has(edge.source) || removed.has(edge.target)),
      ...orphans
    ])
  }

  // `change` returns the new node and must not touch the old one. Wires on outputs that no longer
  // exist, such as a removed branch, go in the same step.
  function update(id: string, label: string, change: (node: CanvasNode) => CanvasNode, options?: CommitOptions) {
    const before = state.nodes.get(id)
    if (!before) return
    const after = change(before)
    if (after === before) return

    const outputs = new Set(nodeOutputs(after, summaryContext).map(output => output.id))
    commit(label, [
      nodeChange(before, after),
      // The points of functions and calls are looked after in settleFunctions().
      ...(after.kind === 'function' || after.kind === 'functionCall' ? [] : edgeRemovals(edge => edge.source === id && !outputs.has(edge.sourceHandle)))
    ], options)
  }

  // An empty label goes back to the kind's name.
  function rename(id: string, label: string, options?: CommitOptions) {
    const next = label.trim() || undefined
    update(id, 'Rename', node => node.label === next ? node : { ...node, label: next }, options)
  }

  // Moving any node of a stack moves all of it, and a group moves everything inside. With `into`, they
  // also go in that group.
  function move(moves: { id: string, position: Point }[], { into, ...options }: CommitOptions & { into?: string } = {}) {
    const changed = new Map<string, CanvasNode>()
    for (const { id, position } of moves) {
      const from = positions.value.get(id)
      if (!from) continue
      const by = { x: position.x - from.x, y: position.y - from.y }
      if (!by.x && !by.y) continue
      for (const inside of withContents([id], state.nodes, links.value)) {
        const node = state.nodes.get(stackOf(inside, links.value)[0]!)!
        changed.set(node.id, { ...node, position: { x: node.position.x + by.x, y: node.position.y + by.y } })
      }
    }

    const all = withContents(moves.map(({ id }) => id), state.nodes, links.value)
    if (into && canJoin(all, into, state.nodes) && state.nodes.has(into) && !all.has(into) && !groupsAround(into, state.nodes).some(group => all.has(group))) {
      for (const node of outermost(all, state.nodes)) changed.set(node.id, inGroup(changed.get(node.id) ?? node, into))
    }
    const changes = [...changed].map(([id, node]) => nodeChange(state.nodes.get(id)!, node))
    commit(moves.length === 1 ? 'Move node' : 'Move nodes', changes, options)
  }

  // Key repeat makes many small moves, which join into one step.
  function nudge(ids: string[], by: Point) {
    move(existing(ids).map(({ id }) => {
      const { x, y } = positions.value.get(id)!
      return { id, position: { x: x + by.x, y: y + by.y } }
    }), { mergeKey: `nudge:${ids.join()}`, mergeWithin: 1000 })
  }

  // Drops the stack that `id` is in at a seam of another one. A loose node is a stack of one. A node in a
  // group stays in there.
  function canStackAt(id: string, seam: Seam): boolean {
    const target = state.nodes.get(seam.upper ?? seam.lower ?? '')
    return isWithin(target?.parentId, state.nodes.get(id)?.parentId, state.nodes) && canDrop(stackOf(id, links.value), seam, state.nodes, summaryContext)
  }

  function stack(id: string, seam: Seam) {
    if (!canStackAt(id, seam)) return
    const nodes = existing(stackOf(id, links.value))
    const changes = dropChanges(nodes.map(node => node.id), seam, state.nodes, state.edges, summaryContext)
    // It joins the group of the stack it lands on.
    const { parentId } = state.nodes.get(seam.upper ?? seam.lower!)!
    const joined = nodes.map(node => node.parentId === parentId ? node : inGroup(node, parentId))

    // On top, the dropped nodes place the stack, so that the target stays where it is.
    if (!seam.upper) {
      const { x, y } = positions.value.get(seam.lower!)!
      const height = nodes.reduce((sum, node) => sum + nodeHeight(node, summaryContext), 0)
      joined[0] = { ...joined[0]!, position: { x, y: y - height } }
    }
    changes.push(...nodes.flatMap((node, index) => joined[index] === node ? [] : nodeChange(node, joined[index]!)))
    commit(plural('Stack', nodes), changes)
  }

  // Everything below the edge moves down a little.
  function breakStack(edgeId: string) {
    const edge = state.edges.get(edgeId)
    const node = edge?.stacked && state.nodes.get(edge.target)
    if (!edge || !node) return
    const { x, y } = positions.value.get(node.id)!
    commit('Break stack', [
      { target: 'edge', id: edgeId, before: edge },
      nodeChange(node, { ...node, position: { x, y: y + BREAK_GAP } })
    ])
  }

  const hiddenOn = (node: CanvasNode) => hiddenPoints(node, links.value, state.edges, summaryContext)

  // Nothing can be wired to the points that are hidden in a stack. `edgeId` is the wire that moves, which can be what
  // hides one.
  function canConnect({ source, sourceHandle, target, targetHandle }: Connection, edgeId?: string): boolean {
    const from = state.nodes.get(source)
    const to = state.nodes.get(target)
    return !!from && !!to
      && (links.value.below.get(source)?.id === edgeId || !hiddenOn(from).output)
      && (links.value.above.get(target)?.id === edgeId || !hiddenOn(to).input)
      && nodeOutputs(from, summaryContext).some(output => output.id === sourceHandle)
      && nodeInputs(to, summaryContext).some(input => input.id === targetHandle)
      && canWire({ id: source, handle: sourceHandle }, { id: target, handle: targetHandle }, state.nodes)
  }

  // Wires an output to an input. An output holds one wire, so an older one on it is replaced.
  // Passing `edgeId` moves that wire instead of adding one. A stacked one stays stacked between the same two nodes, and
  // changes places with the wire on its new output. Anywhere else, it splits the stack.
  function connect(connection: Connection, edgeId?: string) {
    const { source, sourceHandle, target, targetHandle } = connection
    if (!canConnect(connection, edgeId)) return

    const current = edgeId === undefined ? undefined : state.edges.get(edgeId)
    if (edgeId !== undefined && !current) return

    const onOutput = [...state.edges.values()].find(edge => edge.source === source && edge.sourceHandle === sourceHandle)
    if (onOutput?.target === target && onOutput.targetHandle === targetHandle && (!current || current === onOutput)) return

    if (current?.stacked && current.source === source && current.target === target) {
      if (current.sourceHandle === sourceHandle && current.targetHandle === targetHandle) return
      return commit('Move connection', [
        { target: 'edge', id: current.id, before: current, after: { ...current, sourceHandle, targetHandle } },
        ...(onOutput && onOutput !== current
          ? [{ target: 'edge' as const, id: onOutput.id, before: onOutput, after: { ...onOutput, sourceHandle: current.sourceHandle } }]
          : [])
      ])
    }

    const id = current?.id ?? crypto.randomUUID()
    commit(current ? 'Reconnect wire' : 'Connect', [
      ...edgeRemovals(edge => edge === onOutput && edge !== current),
      { target: 'edge', id, before: current, after: { id, source, sourceHandle, target, targetHandle } }
    ])
  }

  function disconnect(edgeIds: Iterable<string>) {
    remove([], edgeIds)
  }

  function copy(ids: Iterable<string>): Fragment {
    const all = withContents(ids, state.nodes)
    const nodes = existing(all).map(node => ({ ...node, position: drawn.value.get(node.id)! }))
    return pickFragment(nodes, state.edges.values(), all)
  }

  // `into` is the group for whatever isn't in a copied group. Null is none.
  function cloneInto(fragment: Fragment, offset: Point, into: string | null): Fragment {
    const clone = cloneFragment(fragment, offset, id => state.nodes.has(id))
    const ids = new Set(clone.nodes.map(node => node.id))
    const allowed = into && canJoin(ids, into, new Map([...state.nodes, ...clone.nodes.map(node => [node.id, node] as const)])) ? into : undefined
    return { ...clone, nodes: clone.nodes.map(node => ids.has(node.parentId ?? '') ? node : inGroup(node, allowed)) }
  }

  // Both return the ids of the new nodes, without the ones inside a new group.
  function paste(fragment: Fragment, offset: Point, into: string | null = null): string[] {
    return insert(plural('Paste', fragment.nodes), cloneInto(fragment, offset, into))
  }

  // Without `into`, copies stay in the group of their original.
  function duplicate(ids: Iterable<string>, offset: Point, into?: string | null): string[] {
    const fragment = copy(ids)
    return insert(plural('Duplicate', fragment.nodes), into === undefined
      ? cloneFragment(fragment, offset, id => state.nodes.has(id))
      : cloneInto(fragment, offset, into))
  }

  // Groups. Stacks are never split between them.

  // Around these nodes, inside the group that holds all of them. Returns its id.
  function createGroup(ids: Iterable<string>, kind: 'group' | 'function' = 'group'): string | null {
    const nodes = outermost(withContents(ids, state.nodes, links.value), state.nodes)
    if (!nodes.length || (kind === 'function' && !canBeFunction(nodes.map(node => node.id), state.nodes))) return null
    const corner = boundsOf(nodes.map(node => boxes.value.get(node.id) ?? nodeBox(node, drawn.value.get(node.id)!, summaryContext)))
    const group = inGroup(createNode(kind, { x: corner.x, y: corner.y }), sharedGroup(nodes, state.nodes))
    if (kind === 'function') group.label = freeName(functionNames())
    commit(`Create ${kind}`, [
      { target: 'node', id: group.id, after: group },
      ...nodes.map(node => nodeChange(node, inGroup(node, group.id)))
    ])
    return group.id
  }

  // Removes only the box. Returns what was in it.
  function ungroup(id: string): string[] {
    const group = state.nodes.get(id)
    if (!isBox(group)) return []
    const nodes = [...state.nodes.values()].filter(node => node.parentId === id)
    commit('Ungroup', [
      ...nodes.map(node => nodeChange(node, inGroup(node, group.parentId))),
      { target: 'node', id, before: group }
    ])
    return nodes.map(node => node.id)
  }

  // Moves nodes to the group around theirs, and next to the one they leave.
  function leaveGroup(ids: Iterable<string>) {
    const leaving = outermost(withContents(ids, state.nodes, links.value), state.nodes).filter(node => state.nodes.has(node.parentId ?? ''))
    const changes = [...Map.groupBy(leaving, node => node.parentId!)].flatMap(([groupId, nodes]) => {
      const outer = state.nodes.get(groupId)!.parentId
      const after = new Map(state.nodes)
      for (const node of nodes) after.set(node.id, inGroup(node, outer))
      const box = boundsOf(nodes.map(node => boxes.value.get(node.id) ?? nodeBox(node, drawn.value.get(node.id)!, summaryContext)))
      const isEmpty = ![...after.values()].some(node => node.parentId === groupId)
      // An empty group goes, and an empty function stays as it was.
      const left = isEmpty
        ? after.get(groupId)!.kind === 'function' && boxes.value.get(groupId)
        : groupBoxes(after, id => drawn.value.get(id)!, summaryContext).get(groupId)
      const by = left ? moveOutside(box, left) : { x: 0, y: 0 }
      return existing(withContents(nodes.map(node => node.id), state.nodes)).map((before) => {
        const { position } = before
        return nodeChange(before, { ...after.get(before.id)!, position: { x: position.x + by.x, y: position.y + by.y } })
      })
    })
    commit('Remove from group', changes)
  }

  // The size it was given with the handles. It still grows when something inside needs more room.
  function resizeGroup(id: string, { x, y, width, height }: Box) {
    update(id, 'Resize group', node => isBox(node) ? { ...node, position: { x, y }, size: { width, height } } : node)
  }

  function fitGroup(id: string) {
    update(id, 'Fit group', (node) => {
      if (!isBox(node) || !node.size) return node
      const { size: _, ...rest } = node
      return rest
    })
  }

  // What the box would be without a size of its own.
  function smallestGroup(id: string): Box | undefined {
    const group = state.nodes.get(id)
    if (!isBox(group) || !group.size) return boxes.value.get(id)
    return groupBoxes(new Map([...state.nodes, [id, { ...group, size: undefined }]]), id => drawn.value.get(id)!, summaryContext).get(id)
  }

  // Functions. Their points appear by themselves for wires that cross the border.

  function createFunction(ids: Iterable<string>): string | null {
    return createGroup(ids, 'function')
  }

  // Keeps its name, color and size.
  function groupToFunction(id: string) {
    const group = state.nodes.get(id)
    if (group?.kind !== 'group' || !canBeFunction([id], state.nodes)) return
    const { points } = createNode('function', group.position) as NodeOf<'function'>
    commit('Turn into a function', [nodeChange(group, { ...group, kind: 'function', points, label: group.label ?? freeName(functionNames()) })])
  }

  // With `from`, the new point is wired to that one, in place of the wire `replaces`.
  function addPoint(id: string, direction: FunctionPoint['direction'], offset?: number, from?: WireEnd, replaces?: string) {
    const node = functionOf(id, state.nodes)
    if (!node) return
    const point = newPoint(node.points, direction, offset)
    commit('Add point', [
      nodeChange(node, { ...node, points: [...node.points, point] }),
      ...(from ? wireChanges(from, { nodeId: id, handleId: point.id }, replaces) : [])
    ])
  }

  function updatePoint(id: string, pointId: string, change: Partial<Pick<FunctionPoint, 'label' | 'offset'>>, options?: CommitOptions) {
    update(id, 'Edit point', node => node.kind === 'function'
      ? { ...node, points: node.points.map(point => point.id === pointId ? { ...point, ...change } : point) }
      : node, options)
  }

  function removePoint(id: string, pointId: string) {
    update(id, 'Delete point', node => node.kind === 'function'
      ? { ...node, points: node.points.filter(point => point.id !== pointId) }
      : node)
  }

  // What is connected to the outside of a function, moved to the same points of another node.
  function outsideWires(id: string, to: string): Change[] {
    const outer = new Set(functionOf(id, state.nodes)?.points.map(point => `${point.direction}:${point.id}`))
    const isInput = (nodeId: string, handleId: string) => nodeId === id && outer.has(`in:${handleId}`)
    return [
      ...[...state.edges.values()].flatMap((edge): Change[] => {
        const source = edge.source === id && outer.has(`out:${edge.sourceHandle}`) ? to : edge.source
        const target = isInput(edge.target, edge.targetHandle) ? to : edge.target
        if (source === edge.source && target === edge.target) return []
        return [{ target: 'edge', id: edge.id, before: edge, after: { ...edge, source, target } }]
      }),
      ...[...state.nodes.values()].flatMap(node =>
        node.kind === 'goTo' && node.target && isInput(node.target.nodeId, node.target.handleId)
          ? nodeChange(node, { ...node, target: { ...node.target, nodeId: to } })
          : [])
    ]
  }

  function isUsedOutside(id: string): boolean {
    return outsideWires(id, '').length > 0
  }

  // Puts a call where the function is, which takes over everything that is connected to it. The function
  // itself moves below the call, free to go anywhere.
  function replaceWithCall(id: string) {
    const node = functionOf(id, state.nodes)
    if (!node || !isUsedOutside(id)) return
    const { x, y } = boxes.value.get(id)!
    const call = inGroup({ ...createNode('functionCall', { x, y }), functionId: id } as NodeOf<'functionCall'>, node.parentId)
    const down = nodeHeight(call, summaryContext) + 2 * BREAK_GAP
    commit('Replace with a call', [
      { target: 'node', id: call.id, after: call },
      ...existing(withContents([id], state.nodes)).map(inside =>
        nodeChange(inside, { ...inside, position: { x: inside.position.x, y: inside.position.y + down } })),
      ...outsideWires(id, call.id)
    ])
  }

  // Makes a call use another function. Wires and values stay where both have the same name.
  function setFunction(id: string, functionId: string) {
    const node = state.nodes.get(id)
    if (node?.kind !== 'functionCall' || node.functionId === functionId) return
    const [from, to] = [functionOf(node.functionId, state.nodes), functionOf(functionId, state.nodes)]
    const matching = (pointId: string) => {
      const point = from?.points.find(point => point.id === pointId)
      return to?.points.find(({ label, direction }) => label === point?.label && direction === point.direction)?.id
    }
    const values = Object.entries(node.values ?? {}).flatMap(([parameterId, value]) => {
      const name = from?.parameters?.find(({ id }) => id === parameterId)?.name
      const same = to?.parameters?.find(parameter => parameter.name === name)
      return same ? [[same.id, value] as const] : []
    })
    commit('Pick function', [
      nodeChange(node, { ...node, functionId, values: values.length ? Object.fromEntries(values) : undefined }),
      ...[...state.edges.values()].filter(edge => edge.source === id || edge.target === id).map((edge): Change => {
        const sourceHandle = edge.source === id ? matching(edge.sourceHandle) : edge.sourceHandle
        const targetHandle = edge.target === id ? matching(edge.targetHandle) : edge.targetHandle
        return { target: 'edge', id: edge.id, before: edge, after: sourceHandle && targetHandle ? { ...edge, sourceHandle, targetHandle } : undefined }
      })
    ])
  }

  // For one of the images of a node, or for all of its texts or pixels. Taking it again keeps what to find, unless the size is different.
  function addScreenshot(id: string, screenshot: Screenshot, index = 0) {
    const node = state.nodes.get(id)
    if (!node || !isDetection(node)) return
    const setups = setupsOf(node)
    const before = setups[index]
    if (!before) return
    const old = state.screenshots.get(before.screenshotId ?? '')?.shot
    const isSameSize = old?.width === screenshot.shot.width && old.height === screenshot.shot.height
    state.screenshots = new Map([...state.screenshots, [screenshot.id, screenshot]])
    unsavedScreenshots.push(screenshot)
    commit('Take screenshot', [nodeChange(node, withSetups(node, setups.with(index, { screenshotId: screenshot.id, target: isSameSize ? before.target : undefined })))])
  }

  // A position that was picked, with the app it was picked on. Without one, an older picture doesn't belong to it.
  function pickPosition(id: string, path: 'at' | 'from' | 'to', value: Value, { color, screenshot }: { color?: Value, screenshot?: Screenshot } = {}) {
    const node = state.nodes.get(id)
    if (!node) return
    if (screenshot) {
      state.screenshots = new Map([...state.screenshots, [screenshot.id, screenshot]])
      unsavedScreenshots.push(screenshot)
    }
    const isForFirst = color && isDetection(node) && soughtIn(node) === 'pixel'
    const withColor = isForFirst ? setPath(node, 'pixels.0.color', color) : node
    const picked = { ...setPath(withColor, path, value), pictures: { ...picturesOf(node), [path]: screenshot?.id } } as CanvasNode
    commit('Pick position', [nodeChange(node, withPictures(picked, id => id))])
  }

  // Turns everything off if any of them is on, otherwise on. Comments never run, so they are skipped. What's
  // inside a group follows the group, and keeps its own setting.
  function toggleEnabled(ids: Iterable<string>) {
    const nodes = outermost(ids, state.nodes).filter(node => node.kind !== 'comment')
    const enabled = !nodes.some(node => node.enabled)
    commit(
      plural(enabled ? 'Turn on' : 'Turn off', nodes),
      nodes.filter(node => node.enabled !== enabled).map(node => nodeChange(node, { ...node, enabled }))
    )
  }

  // Variables, and the parameters of functions. Nodes that use a removed one keep its name, so undo brings everything back.

  // The function that has this parameter.
  function ownerOf(id: string): FunctionNode | undefined {
    return [...state.nodes.values()].find((node): node is FunctionNode => node.kind === 'function' && !!node.parameters?.some(parameter => parameter.id === id))
  }

  function addVariable(functionId?: string): string {
    const owner = functionOf(functionId ?? '', state.nodes)
    const variable = newVariable([...state.variables.values(), ...(owner?.parameters ?? allParameters(state.nodes))], owner ? 'parameter' : 'variable')
    commit(owner ? 'Add parameter' : 'Add variable', [
      owner ? nodeChange(owner, { ...owner, parameters: [...owner.parameters ?? [], variable] }) : { target: 'variable', id: variable.id, after: variable }
    ])
    return variable.id
  }

  // A new name also changes every formula that uses it.
  function updateVariable(id: string, change: Partial<Omit<Variable, 'id'>>, options?: CommitOptions) {
    const owner = ownerOf(id)
    const before = state.variables.get(id) ?? owner?.parameters?.find(parameter => parameter.id === id)
    if (!before) return
    const after = { ...before, ...change }
    const isRenamed = canRename(before, after, owner)
    commit(owner ? 'Edit parameter' : 'Edit variable', [
      owner
        ? nodeChange(owner, { ...owner, parameters: owner.parameters!.map(parameter => parameter === before ? after : isRenamed ? renameInFormulas(parameter, before.name, after.name) : parameter) })
        : { target: 'variable', id, before, after },
      ...(isRenamed ? renamedFormulas(before, after, owner) : [])
    ], options)
  }

  function canRename(before: Variable, after: Variable, owner?: FunctionNode): boolean {
    const others = [...state.variables.values(), ...(owner ? owner.parameters! : allParameters(state.nodes))]
    // With two of the same name, nobody knows which one a formula means.
    const isShared = others.some(other => other.id !== before.id && other.name === before.name)
    return before.name !== after.name && !isShared && !variableProblems(after, others).name
  }

  // A parameter is only known directly in its function.
  function renamedFormulas(before: Variable, after: Variable, owner?: FunctionNode): Change[] {
    const nodes = [...state.nodes.values()].flatMap((node): Change[] => {
      if (owner && functionAround(node.id, state.nodes) !== owner.id) return []
      const renamed = renameInFormulas(node, before.name, after.name)
      return renamed === node ? [] : [{ target: 'node', id: node.id, before: node, after: renamed }]
    })
    if (owner) return nodes
    // What a dictionary starts with can have others in it.
    const variables = [...state.variables.values()].flatMap((variable): Change[] => {
      const renamed = renameInFormulas(variable, before.name, after.name)
      return renamed === variable || variable.id === before.id ? [] : [{ target: 'variable', id: variable.id, before: variable, after: renamed }]
    })
    const overrides = renameInFormulas(state.overrides, before.name, after.name)
    return overrides === state.overrides ? [...nodes, ...variables] : [...nodes, ...variables, { target: 'overrides', id: 'overrides', before: state.overrides, after: overrides }]
  }

  function removeVariable(id: string) {
    const before = state.variables.get(id)
    if (before) return commit('Delete variable', [{ target: 'variable', id, before }])
    const owner = ownerOf(id)
    if (!owner) return
    commit('Delete parameter', [...state.nodes.values()].flatMap((node) => {
      if (node === owner) return nodeChange(owner, { ...owner, parameters: owner.parameters!.filter(parameter => parameter.id !== id) })
      if (node.kind !== 'functionCall' || !node.values?.[id]) return []
      return nodeChange(node, { ...node, values: Object.fromEntries(Object.entries(node.values).filter(([key]) => key !== id)) })
    }))
  }

  // The space's own settings

  // Nothing means everywhere.
  function setOnlyIn(windows: WindowMatch[] | undefined, options?: CommitOptions) {
    const after = windows?.length ? windows : undefined
    if (after !== state.onlyIn) commit('Edit apps', [{ target: 'onlyIn', id: 'onlyIn', before: state.onlyIn, after }], options)
  }

  // Undefined turns one off.
  function setOverrides(change: SpaceOverrides, options?: CommitOptions) {
    const kept = Object.entries({ ...state.overrides, ...change }).filter(([, value]) => value !== undefined)
    const after: SpaceOverrides | undefined = kept.length ? Object.fromEntries(kept) : undefined
    commit('Edit settings', [{ target: 'overrides', id: 'overrides', before: state.overrides, after }], options)
  }

  const canUndo = computed(() => state.undoStack.length > 0)
  const canRedo = computed(() => state.redoStack.length > 0)

  // Getters rather than refs, so it reads the same in templates when passed as a prop.
  return {
    get nodes(): ReadonlyMap<string, CanvasNode> { return state.nodes },
    get edges(): ReadonlyMap<string, GraphEdge> { return state.edges },
    get variables(): ReadonlyMap<string, Variable> { return state.variables },
    get onlyIn(): readonly WindowMatch[] | undefined { return state.onlyIn },
    get overrides(): Readonly<SpaceOverrides> { return state.overrides ?? {} },
    get screenshots(): ReadonlyMap<string, Screenshot> { return state.screenshots },
    get paths(): ReadonlyMap<string, MousePath> { return state.paths },
    // Where nodes are drawn. Use this instead of a node's own position.
    get positions(): ReadonlyMap<string, Point> { return positions.value },
    // The box of each group.
    get boxes(): ReadonlyMap<string, Box> { return boxes.value },
    get links() { return links.value },
    get canUndo() { return canUndo.value },
    get canRedo() { return canRedo.value },
    get saveError() { return state.saveError },
    summaryContext,
    toGraph,
    flush,
    close,
    addScreenshot,
    pickPosition,
    addRecording,
    commit,
    seal,
    undo,
    redo,
    add,
    remove,
    update,
    rename,
    move,
    nudge,
    canStackAt,
    stack,
    breakStack,
    canConnect,
    connect,
    disconnect,
    copy,
    paste,
    duplicate,
    createGroup,
    ungroup,
    leaveGroup,
    resizeGroup,
    fitGroup,
    smallestGroup,
    createFunction,
    groupToFunction,
    addPoint,
    updatePoint,
    removePoint,
    setFunction,
    isUsedOutside,
    replaceWithCall,
    toggleEnabled,
    addVariable,
    updateVariable,
    removeVariable,
    setOnlyIn,
    setOverrides
  }
}
