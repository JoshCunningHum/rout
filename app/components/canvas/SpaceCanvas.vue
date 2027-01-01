<script setup lang="ts">
import { invoke, isTauri } from '@tauri-apps/api/core'
import type { ContextMenuItem } from '@nuxt/ui'
import {
  Background,
  MiniMap,
  SelectionMode,
  VueFlow,
  setupVueFlow,
  useNodesInitialized,
  useVueFlowStore,
  type Connection as FlowConnection,
  type ConnectEndEvent,
  type ConnectionLineProps,
  type Edge,
  type EdgeTypesObject,
  type NodeDragEvent,
  type NodeTypesObject
} from '@xyflow/vue'
import { CanvasKey, type FlowNode, type NodeAction } from '~/composables/use-canvas'
import type { Connection, SpaceEditor, WireEnd } from '~/composables/use-space-editor'
import { applyEdit, detailsState, goToTargets, type DetailsEdit } from '~/lib/details'
import { FORM_GAP, FORM_MARGIN, GRID, NODE_SIZE } from '~/constants/nodes'
import { edgePointer } from '~/lib/editor/offscreen'
import { findNodes } from '~/lib/editor/search'
import { callable, callsOf, canBeFunction, canJoin, functionFor, functionOf, parametersAround, pointTops, scopeOf } from '~/lib/editor/functions'
import { groupAt, groupBoxes, groupsAround, isBox, isOn, isWithin, outermost, withContents } from '~/lib/editor/groups'
import { around, level, levelGuide, snap, type Ends, type Guide } from '~/lib/editor/snapping'
import { findSeam, hiddenPoints, nodeHeight, pointOn, stackOf, type Box, type Point, type Seam } from '~/lib/editor/stacks'
import { fragmentFromText, fragmentToText, type Fragment } from '~/lib/editor/clipboard'
import { startingTriggers } from '~/lib/editor/triggers'
import { wirePath } from '~/lib/editor/wires'
import { canConvert } from '~/lib/nodes/conditions'
import { bannerOf } from '~/lib/running'
import { liveScript, scriptOf } from '~/lib/translators/space-script'
import { recordedNodes, type Recording } from '~/lib/recording/nodes'
import type { ScreenArea } from '~/lib/recording/paths'
import { isMoving, pathView, type PathView } from '~/lib/recording/view'
import type { Problem } from '~/lib/analyzer/problems'
import { definitionOf, nodeOutputs, nodeTitle } from '~/lib/nodes/registry'
import type { GraphEdge, NodeKind } from '~/types/space'
import CanvasNode from './CanvasNode.vue'
import CanvasWire from './CanvasWire.vue'
import CommentNode from './CommentNode.vue'
import GroupNode from './GroupNode.vue'

// The editor owns the graph: Vue Flow gets a copy of it in sync(), adds selection and dragging, and
// reports back what the user did. Give it a `key` per space.
const props = defineProps<{ editor: SpaceEditor, spaceId: string, spaceName: string }>()
const emit = defineEmits<{ toggleLog: [] }>()

const MIN_ZOOM = 0.1
const MAX_ZOOM = 2

// Not <VueFlowProvider>: in 2.1.0 that one turns off dragging, connecting and selecting unless each is
// passed as a prop.
const flow = setupVueFlow<FlowNode>()
// Not `group`: Vue Flow has its own node with that name, and draws a square border around it.
const nodeTypes = { node: markRaw(CanvasNode), comment: markRaw(CommentNode), groupBox: markRaw(GroupNode) } as unknown as NodeTypesObject<FlowNode>
const edgeTypes = { default: markRaw(CanvasWire) } as unknown as EdgeTypesObject

const wrapper = useTemplateRef<HTMLElement>('wrapper')
const { width, height } = useElementSize(wrapper)

// Graph to Vue Flow

function sync() {
  const nodes = new Map(flow.getNodes.value.map(node => [node.id, node]))
  flow.setNodes([...props.editor.nodes.values()].map((node): FlowNode => {
    const current = nodes.get(node.id)
    const { x, y } = props.editor.positions.get(node.id)!
    const box = props.editor.boxes.get(node.id)
    if (current?.data.node === node && current.position.x === x && current.position.y === y
      && (!box || (current.width === box.width && current.height === box.height))) return current
    return {
      // Keeps the selection and the measured size.
      ...current,
      id: node.id,
      type: isBox(node) ? 'groupBox' : node.kind === 'comment' ? 'comment' : 'node',
      position: { x, y },
      data: { node },
      // For the break buttons, which show while the mouse is over it.
      class: 'group/node',
      ...(node.kind === 'comment' && node.size),
      ...(box && { width: box.width, height: box.height, style: { '--depth': groupsAround(node.id, props.editor.nodes).length } })
    }
  }))

  const edges = new Map(flow.getEdges.value.map(edge => [edge.id, edge]))
  flow.setEdges([...props.editor.edges.values()].filter(edge => !edge.stacked).map((edge): Edge => ({
    ...edge,
    class: toneOf(edge),
    selected: edges.get(edge.id)?.selected
  })))
}

function toneOf({ source, sourceHandle }: GraphEdge) {
  const node = props.editor.nodes.get(source)
  return node && nodeOutputs(node, props.editor.summaryContext).find(({ id }) => id === sourceHandle)?.tone
}

// In sync, so nodes that were just added can be selected right after.
watch([() => props.editor.nodes, () => props.editor.edges, () => props.editor.positions], sync, { immediate: true, flush: 'sync' })

// Selection

const selectedNodes = computed(() => flow.getSelectedNodes.value.map(node => node.id))
const selectedEdges = computed(() => flow.getSelectedEdges.value.map(edge => edge.id))

const activeId = computed(() => selectedNodes.value.length === 1 ? selectedNodes.value[0]! : null)

function select(nodeIds: Iterable<string>, edgeIds: Iterable<string> = []) {
  const nodes = new Set(nodeIds)
  const edges = new Set(edgeIds)
  flow.setNodes(all => all.map(node => !!node.selected === nodes.has(node.id) ? node : { ...node, selected: nodes.has(node.id) }))
  flow.setEdges(all => all.map(edge => !!edge.selected === edges.has(edge.id) ? edge : { ...edge, selected: edges.has(edge.id) }))
}

function selectAll() {
  select(props.editor.nodes.keys(), props.editor.edges.keys())
}

// Places on the canvas

// The last place of the mouse over the canvas, in window pixels.
let mouse: { x: number, y: number } | null = null

function cursor() {
  if (mouse) return mouse
  const box = wrapper.value!.getBoundingClientRect()
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

// Adding

// `x` and `y` are inside the canvas element, `at` is on the canvas. `from` is the point a wire was
// dropped from, and the new node is wired to it. `replaces` is the wire that makes way for that one.
const addMenu = shallowRef<{ x: number, y: number, at: { x: number, y: number }, from?: WireEnd, replaces?: string } | null>(null)

function openAddMenu(at = cursor(), from?: WireEnd, replaces?: string) {
  const box = wrapper.value!.getBoundingClientRect()
  addMenu.value = { x: at.x - box.x, y: at.y - box.y, at: flow.screenToFlowPosition(at), from, replaces }
}

// The toolbar's button is far from where a node should go, so it adds in the middle.
function openAddMenuInMiddle() {
  mouse = null
  openAddMenu()
}

// Picking "Call a function" goes on to a second menu at the same spot.
const functionMenu = shallowRef<typeof addMenu.value>(null)

const groupAtMenu = (menu: typeof addMenu.value) => menu ? groupAt(menu.at, props.editor.boxes, props.editor.nodes) : undefined
const inFunction = computed(() => !!functionFor(groupAtMenu(addMenu.value), props.editor.nodes))

const callableHere = computed(() => {
  const from = functionMenu.value?.from
  const direction = from?.type === 'source' ? 'in' : 'out'
  // From a wire, only the ones with a point to end it on.
  return callable(groupAtMenu(functionMenu.value), props.editor.nodes)
    .filter(({ points }) => !from || points.some(point => point.direction === direction))
})

function pickKind(kind: NodeKind) {
  const menu = addMenu.value!
  addMenu.value = null
  if (kind === 'functionCall') functionMenu.value = menu
  else addNode(kind, menu)
}

function pickFunction(id: string) {
  const menu = functionMenu.value!
  functionMenu.value = null
  addNode('functionCall', menu, id)
}

function addNode(kind: NodeKind, menu: NonNullable<typeof addMenu.value>, functionId?: string) {
  const { at, from, replaces } = menu
  const into = groupAtMenu(menu)
  if (from) {
    // The new node's point goes where the wire was dropped: an input is on the left, an output on the right.
    const x = from.type === 'source' ? at.x : at.x - 200
    const id = props.editor.add(kind, { x: Math.round(x), y: Math.round(at.y - 20) }, from, replaces, into, functionId)
    select([id])
    if (kind === 'function') editingId.value = id
    return
  }

  // The spot is the node's icon. Adding again without moving the mouse goes next to the last one.
  const position = { x: Math.round(at.x - 20), y: Math.round(at.y - 20) }
  const taken = [...props.editor.positions.values()]
  while (taken.some(({ x, y }) => Math.abs(x - position.x) < 20 && Math.abs(y - position.y) < 20)) {
    position.x += 30
    position.y += 30
  }

  const id = props.editor.add(kind, position, undefined, undefined, into, functionId)
  select([id])
  if (kind === 'comment' || kind === 'function') editingId.value = id
}

// Recording. The app listens (src-tauri/src/recording.rs), and what it heard becomes a stack.

const toast = useToast()
const recordOptions = useRecordOptions()
const recordOpen = ref(false)
// Where the menu was, for the new nodes.
let recordAt: NonNullable<typeof addMenu.value> | null = null
// Outlives this canvas, like the recording itself.
const isRecording = useState('is-recording', () => false)
let isGone = false
onBeforeUnmount(() => isGone = true)
onMounted(async () => {
  if (isTauri()) isRecording.value = await invoke<boolean>('is_recording')
})

const stopRecording = async (discard: boolean) => {
  await invoke('stop_recording', { discard })
  // When the page that started it is gone, nothing else clears this.
  isRecording.value = await invoke<boolean>('is_recording')
}
const appMenu = shallowRef<typeof addMenu.value>(null)

function onRecord(how: 'now' | 'switch' | 'setup') {
  recordAt = addMenu.value
  addMenu.value = null
  if (how === 'now') recordOptions.value.switchFirst = false
  if (how === 'setup') recordOpen.value = true
  else if (how === 'switch') appMenu.value = recordAt
  else void startRecording()
}

function recordIn(app: string) {
  appMenu.value = null
  Object.assign(recordOptions.value, { app, switchFirst: true })
  void startRecording()
}

const shownPath = shallowRef<PathView | null>(null)

async function showPath(id: string) {
  const node = props.editor.nodes.get(id)
  if (!isMoving(node)) return
  let screens: ScreenArea[] = []
  try {
    if (isTauri()) screens = await invoke<ScreenArea[]>('screen_areas')
  } catch (error) {
    // Then it's shown without a screen around it.
    console.error('The screens could not be read:', error)
  }
  const view = pathView(node, props.editor, screens)
  if (typeof view === 'string') toast.add({ id: 'path', title: view })
  else shownPath.value = view
}

async function startRecording() {
  const menu = recordAt
  if (!menu || isRecording.value) return
  if (!isTauri()) {
    toast.add({ id: 'record', title: 'Recording only works in the app' })
    return
  }
  const { switchFirst, app, mouse, keyboard, ...keeps } = recordOptions.value
  isRecording.value = true
  try {
    const recording = await invoke<Recording | null>('start_recording', { switchTo: switchFirst ? app : null, mouse, keyboard })
    // Discarded.
    if (!recording) return
    if (isGone) {
      toast.add({ id: 'record', title: 'The recording was lost', description: 'Its space was closed before it ended.', color: 'error', duration: 0 })
      return
    }
    const { nodes, paths, skipped } = recordedNodes(recording, keeps)
    const left = skipped ? `${skipped === 1 ? 'One key was' : `${skipped} keys were`} left out, because rout can't press them on their own yet.` : undefined
    if (!nodes.length) {
      toast.add({ id: 'record', title: 'Nothing was recorded', description: left })
      return
    }
    const { at, from, replaces } = menu
    const position = { x: Math.round(from?.type === 'target' ? at.x - 200 : from ? at.x : at.x - 20), y: Math.round(at.y - 20) }
    select(props.editor.addRecording(nodes, paths, position, from, replaces, groupAtMenu(menu)))
    if (left) toast.add({ id: 'record', title: 'Not everything was recorded', description: left })
  } catch (error) {
    toast.add({ id: 'record', title: 'Recording didn\'t work', description: String(error), color: 'error', duration: 0 })
  } finally {
    isRecording.value = false
  }
}

function onDoubleClick(event: MouseEvent) {
  if ((event.target as Element).classList.contains('vue-flow__pane')) openAddMenu({ x: event.clientX, y: event.clientY })
}

// Moving. Holding Alt when a drag starts duplicates: the dragged nodes become the copies, and
// stand-ins keep the originals and their wires in place until the drop.

const STAND_IN = 'stand-in:'
let duplicating = false

// Dragging any node of a stack drags all of it, and a group everything inside, but Vue Flow only moves
// what is under the mouse or selected.
// These are the ids of every node that moves.
let dragged = new Set<string>()

// The other stacks as they were when the drag started. The places to drop don't move along when nodes
// make room for the ghost.
let targets: (Box & { id: string })[][] = []

// What it can line up with. Groups around it change along with it, so they don't count.
let others: Box[] = []
const settings = useAppSettings()
const guides = shallowRef<Guide[]>([])
let snapFrame = 0
const SNAP_REACH = 6

const heightOf = (id: string) => nodeHeight(props.editor.nodes.get(id)!, props.editor.summaryContext)

function onDragStart({ event, nodes }: NodeDragEvent<FlowNode>) {
  dragged = withContents(nodes.map(node => node.id), props.editor.nodes, props.editor.links)
  duplicating = event.altKey
  const { nodes: all, positions, links } = props.editor
  const isAround = (id: string) => [...dragged].some(inside => isWithin(inside, id, all))
  others = settings.value.lineUp
    ? [...all.keys()].filter(id => (duplicating || !dragged.has(id)) && !isAround(id)).map(drawnBox).filter(isInView)
    : []
  if (!duplicating) {
    targets = [...all.keys()]
      .filter(id => !dragged.has(id) && !links.above.has(id) && !isBox(all.get(id)))
      .map(first => stackOf(first, links).map(id => ({ id, ...positions.get(id)!, width: NODE_SIZE.width, height: heightOf(id) })))
    return
  }

  const standIn = (id: string) => dragged.has(id) ? STAND_IN + id : id
  flow.setNodes(all => [
    ...all,
    ...[...dragged].map((id): FlowNode => {
      const { selected: _, ...node } = flow.getNode(id)!
      return { ...node, id: standIn(id), position: { ...props.editor.positions.get(id)! }, selectable: false, draggable: false }
    })
  ])
  flow.setEdges(all => all.flatMap((edge) => {
    const original = { ...edge, id: STAND_IN + edge.id, source: standIn(edge.source), target: standIn(edge.target) }
    return dragged.has(edge.source) && dragged.has(edge.target) ? [original, edge] : [original]
  }))
}

const drawnBox = (id: string): Box =>
  props.editor.boxes.get(id) ?? { ...props.editor.positions.get(id)!, ...sizeOf(id) }

function sizeOf(id: string) {
  const node = props.editor.nodes.get(id)!
  return node.kind === 'comment' ? { ...node.size } : { width: NODE_SIZE.width, height: heightOf(id) }
}

function isInView(box: Box) {
  const { x, y, zoom } = flow.viewport.value
  const [left, top] = [x + box.x * zoom, y + box.y * zoom]
  return left < width.value && top < height.value && left + box.width * zoom > 0 && top + box.height * zoom > 0
}

// Where the end of a wire is. The box of a function can be another one while something in it is dragged.
function endOf(edge: GraphEdge, type: 'source' | 'target', boxes = props.editor.boxes): Point | undefined {
  const [id, handleId] = type === 'source' ? [edge.source, edge.sourceHandle] : [edge.target, edge.targetHandle]
  const { nodes, positions, summaryContext } = props.editor
  const box = boxes.get(id)
  const called = functionOf(id, nodes)
  if (called && box) {
    const top = pointTops(called, box.height).get(handleId)
    const isLeft = called.points.find(point => point.id === handleId)?.direction === 'in'
    return top === undefined ? undefined : { x: box.x + (isLeft ? 0 : box.width), y: box.y + top }
  }
  const node = nodes.get(id)
  const at = node && positions.get(id)
  const point = at && pointOn(node, type, handleId, summaryContext)
  return point && { x: at.x + point.x, y: at.y + point.y }
}

// The wires from what is dragged to something else. Copies don't have those.
function endsOf(by: Point): Ends[] {
  if (!settings.value.levelPoints || duplicating) return []
  const { edges, nodes, positions, summaryContext } = props.editor
  const wires = [...edges.values()].filter(({ source, target }) => dragged.has(source) !== dragged.has(target))
  if (!wires.length) return []
  // A function around what is dragged can change its size along with it.
  const boxes = groupBoxes(nodes, (id) => {
    const { x, y } = isBox(nodes.get(id)) ? nodes.get(id)!.position : positions.get(id)!
    return dragged.has(id) ? { x: x + by.x, y: y + by.y } : { x, y }
  }, summaryContext)
  return wires.flatMap((edge) => {
    const [mine, theirs] = dragged.has(edge.source)
      ? [endOf(edge, 'source'), endOf(edge, 'target', boxes)]
      : [endOf(edge, 'target'), endOf(edge, 'source', boxes)]
    return mine && theirs ? [{ mine: { x: mine.x + by.x, y: mine.y + by.y }, theirs }] : []
  })
}

// Of a function that stays where it is.
function levelPoint(id: string, pointId: string, top: number): number {
  const box = props.editor.boxes.get(id)
  if (!settings.value.levelPoints || !box) return top
  const ends = [...props.editor.edges.values()].flatMap((edge): Ends[] => {
    const isSource = edge.source === id && edge.sourceHandle === pointId
    if (!isSource && (edge.target !== id || edge.targetHandle !== pointId)) return []
    const [mine, theirs] = [endOf(edge, isSource ? 'source' : 'target'), endOf(edge, isSource ? 'target' : 'source')]
    return mine && theirs ? [{ mine: { x: mine.x, y: box.y + top }, theirs }] : []
  })
  const straight = level(ends, SNAP_REACH / flow.viewport.value.zoom)
  guides.value = straight ? [levelGuide(straight)] : []
  return straight ? straight.theirs.y - box.y : top
}

// The same way for everything that is dragged, so it stays one piece.
function snapped(by: { x: number, y: number }): { x: number, y: number, guides: Guide[] } {
  const { snapToGrid: grid, lineUp } = settings.value
  const boxes = [...dragged].filter(id => props.editor.nodes.has(id)).map(drawnBox)
  const ends = endsOf(by)
  if ((!grid && !lineUp && !ends.length) || !boxes.length) return { ...by, guides: [] }
  const box = around(boxes)
  const more = snap({ ...box, x: box.x + by.x, y: box.y + by.y }, others, { grid, lineUp, reach: SNAP_REACH / flow.viewport.value.zoom }, ends)
  return { x: by.x + more.x, y: by.y + more.y, guides: more.guides }
}

// Where the dragged stack would snap to. The ghost shows it, and in between two nodes the lower ones make room.
const ghost = shallowRef<{ seam: Seam, box: Box } | null>(null)

function findGhost(by: { x: number, y: number }, mouseY: number) {
  const { positions, links } = props.editor
  const ids = [...dragged]
  // Only one stack at a time, or one loose node.
  if (duplicating || isBox(props.editor.nodes.get(ids[0]!)) || stackOf(ids[0]!, links).length !== ids.length) return null

  const start = positions.get(ids[0]!)!
  const box: Box = {
    x: start.x + by.x,
    y: start.y + by.y,
    width: NODE_SIZE.width,
    height: ids.reduce((sum, id) => sum + heightOf(id), 0)
  }
  const seam = findSeam(box, mouseY, targets, seam => props.editor.canStackAt(ids[0]!, seam))
  if (!seam) return null
  const { x, y } = positions.get(seam.upper ?? seam.lower!)!
  return { seam, box: { ...box, x, y: seam.upper ? y + heightOf(seam.upper) : y - box.height } }
}

// On the screen, so the line is as thin whatever the zoom is.
function guidePath(axis: Guide['axis'], at: number, from: number, to: number) {
  const { x, y, zoom } = flow.viewport.value
  return axis === 'x' ? `M${x + at * zoom} ${y + from * zoom}V${y + to * zoom}` : `M${x + from * zoom} ${y + at * zoom}H${x + to * zoom}`
}

// The group that gets what is dragged. A node only leaves its group through the menu or the form, so
// from there it can only go further in. Copies can go anywhere.
const joiningId = shallowRef<string | null>(null)

function findGroup(at: { x: number, y: number }) {
  const { nodes, boxes } = props.editor
  const parents = outermost(dragged, nodes).map(node => node.parentId)
  return groupAt(at, boxes, nodes, id => !dragged.has(id) && canJoin(dragged, id, nodes)
    && (duplicating || (parents.some(parent => parent !== id) && parents.every(parent => isWithin(id, parent, nodes))))) ?? null
}

function dragOffset(node: FlowNode) {
  const start = props.editor.positions.get(node.id)
  return { x: node.position.x - (start?.x ?? 0), y: node.position.y - (start?.y ?? 0) }
}

function onDrag({ event, node, nodes }: NodeDragEvent<FlowNode>) {
  const { positions, links } = props.editor
  // Something else, such as undo, removed a dragged node.
  if ([...dragged].some(id => !positions.has(id))) return
  const byHand = dragOffset(node)
  const { clientX, clientY } = 'changedTouches' in event ? event.changedTouches[0]! : event
  const at = flow.screenToFlowPosition({ x: clientX, y: clientY })
  ghost.value = findGhost(byHand, at.y)
  joiningId.value = ghost.value ? null : findGroup(at)
  const by = ghost.value ? { ...byHand, guides: [] } : snapped(byHand)
  guides.value = by.guides

  const byMouse = new Set(nodes.map(({ id }) => id))
  const { seam, box } = ghost.value ?? {}
  const stack = seam?.upper && seam.lower ? stackOf(seam.lower, links) : []
  const pushed = new Set(stack.slice(stack.indexOf(seam?.lower ?? '')))

  const place = (id: string, from: { x: number, y: number }) => ({
    x: from.x + (dragged.has(id) ? by.x : 0),
    y: from.y + (dragged.has(id) ? by.y : pushed.has(id) ? box!.height : 0)
  })
  // The groups fit their nodes along the way. A copy leaves the original's group as it is.
  const boxes = duplicating
    ? new Map([...props.editor.boxes].map(([id, group]) => [id, { ...group, ...place(id, group) }]))
    : groupBoxes(props.editor.nodes, id => place(id, isBox(props.editor.nodes.get(id)) ? props.editor.nodes.get(id)!.position : positions.get(id)!), props.editor.summaryContext)

  flow.setNodes((all) => {
    let moved = false
    const next = all.map((item) => {
      const drawn = positions.get(item.id)
      if (!drawn || byMouse.has(item.id)) return item
      const group = boxes.get(item.id)
      const { x, y } = group ?? place(item.id, drawn)
      if (item.position.x === x && item.position.y === y
        && (!group || (item.width === group.width && item.height === group.height))) return item
      moved = true
      return { ...item, position: { x, y }, ...(group && { width: group.width, height: group.height }) }
    })
    return moved ? next : all
  })

  // Vue Flow puts what is under the mouse where the mouse is, in the next frame. This comes right after that.
  cancelAnimationFrame(snapFrame)
  if (by.x === byHand.x && by.y === byHand.y) return
  snapFrame = requestAnimationFrame(() => flow.setNodes(all => all.map((item) => {
    const drawn = byMouse.has(item.id) && positions.get(item.id)
    return drawn ? { ...item, position: { x: drawn.x + by.x, y: drawn.y + by.y } } : item
  })))
}

function onDragStop({ node, nodes }: NodeDragEvent<FlowNode>) {
  cancelAnimationFrame(snapFrame)
  const seam = ghost.value?.seam
  const into = joiningId.value
  const by = snapped(dragOffset(node))
  const ids = [...dragged].filter(id => props.editor.nodes.has(id))
  const { positions } = props.editor
  ghost.value = null
  guides.value = []
  joiningId.value = null
  dragged = new Set()

  if (duplicating) {
    duplicating = false
    sync()
    if (by.x || by.y) select(props.editor.duplicate(ids, by, into))
    return
  }

  if (seam && ids[0]) props.editor.stack(ids[0], seam)
  else props.editor.move(nodes.filter(({ id }) => positions.has(id)).map(({ id }) => {
    const { x, y } = positions.get(id)!
    return { id, position: { x: x + by.x, y: y + by.y } }
  }), { into: into ?? undefined })
  // Puts back whatever only moved to make room.
  sync()
}

// Wiring

function toConnection({ source, sourceHandle, target, targetHandle }: FlowConnection): Connection | null {
  return sourceHandle && targetHandle ? { source, sourceHandle, target, targetHandle } : null
}

// With a wire being replaced, that one moves instead of adding another.
function onConnect(connection: FlowConnection) {
  const wire = toConnection(connection)
  if (wire && !placing) props.editor.connect(wire, replacing ?? undefined)
}

function onConnectEnd({ event, connectionState: { fromHandle, toHandle, isValid } }: ConnectEndEvent<FlowNode>) {
  wiring.value = false
  // A wire being replaced goes back to where it was.
  if (replacing || !fromHandle?.id) return
  const from: WireEnd = { type: fromHandle.type, nodeId: fromHandle.nodeId, handleId: fromHandle.id }
  if (toHandle) {
    // On the other dot of a function's point, which is so close that the right one was meant.
    if (!isValid && toHandle.id && toHandle.type === from.type) props.editor.connect(between(from, { nodeId: toHandle.nodeId, handleId: toHandle.id }))
    return
  }
  const { clientX: x, clientY: y } = 'changedTouches' in event ? event.changedTouches[0]! : event
  const border = borderAt(flow.screenToFlowPosition({ x, y }), from)
  if (border) return props.editor.addPoint(border.id, border.direction, border.offset, from)
  if (from.type === 'target' && setEntry(from, { x, y })) return
  // On the empty canvas, a new wire adds a node to end it on.
  if (isEmptyAt(x, y)) openAddMenu({ x, y }, from)
}

function between(from: WireEnd, to: { nodeId: string, handleId: string }): Connection {
  const [source, target] = from.type === 'source' ? [from, to] : [to, from]
  return { source: source.nodeId, sourceHandle: source.handleId, target: target.nodeId, targetHandle: target.handleId }
}

// How close to the border of a function a wire has to be dropped to get its own point there.
const BORDER = 14

function borderAt({ x, y }: { x: number, y: number }, from: WireEnd) {
  const { nodes, boxes } = props.editor
  const scope = scopeOf({ id: from.nodeId, handle: from.handleId }, from.type, nodes)
  for (const [id, box] of boxes) {
    if (nodes.get(id)?.kind !== 'function' || y < box.y || y > box.y + box.height) continue
    const direction = (from.type === 'source') === (scope !== id) ? 'in' : 'out'
    const border = direction === 'in' ? box.x : box.x + box.width
    if (Math.abs(x - border) <= BORDER) return { id, direction, offset: Math.round((y - box.y) / box.height * 1000) / 10 } as const
  }
}

// An input dropped on the top of its own node, in a stack, is where the node above comes in from then on.
function setEntry({ nodeId, handleId }: WireEnd, at: { x: number, y: number }) {
  const edge = props.editor.links.above.get(nodeId)
  const top = props.editor.positions.get(nodeId)
  const { x, y } = flow.screenToFlowPosition(at)
  if (!edge || !top || x < top.x || x > top.x + NODE_SIZE.width || Math.abs(y - top.y) > NODE_SIZE.title / 2) return false
  props.editor.connect({ ...edge, targetHandle: handleId }, edge.id)
  return true
}

// Dragging the dashed line inside a stacked node moves that end of it to another point. The other end stays where the two
// nodes meet. Dropped anywhere else, it goes back.

const movingLine = shallowRef<string | null>(null)
// On the canvas, with the point it would go to.
const movedLine = shallowRef<{ from: { x: number, y: number }, to: { x: number, y: number }, isOn: boolean } | null>(null)

function onLinePress(press: PointerEvent, edgeId: string, end: 'source' | 'target') {
  const edge = props.editor.edges.get(edgeId)
  const seam = edge && props.editor.positions.get(edge.target)
  if (press.button !== 0 || pickingFor.value || !edge || !seam) return
  const from = { x: seam.x + NODE_SIZE.width / 2, y: seam.y }
  let found: Connection | null = null

  const stops = [
    useEventListener(window, 'pointermove', (event) => {
      if (!movingLine.value && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < WIRE_DRAG) return
      movingLine.value = edgeId
      const points = [...wrapper.value!.querySelectorAll<HTMLElement>(`.vue-flow__handle.${end}`)].flatMap((point) => {
        const { nodeid: id, handleid: handle } = point.dataset
        const distance = distanceTo(point, event)
        if (!id || !handle || distance > CONNECTION_RADIUS) return []
        const connection: Connection = { ...edge, [end]: id, [`${end}Handle`]: handle }
        return props.editor.canConnect(connection, edgeId) ? [{ point, connection, distance }] : []
      })
      const best = points.sort((a, b) => a.distance - b.distance)[0]
      found = best?.connection ?? null
      const box = best?.point.getBoundingClientRect()
      const to = box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : { x: event.clientX, y: event.clientY }
      movedLine.value = { from, to: flow.screenToFlowPosition(to), isOn: !!best }
    }),
    useEventListener(window, ['pointerup', 'pointercancel', 'blur'], (event) => {
      stops.forEach(stop => stop())
      const isDropped = event.type === 'pointerup' && movingLine.value
      movingLine.value = null
      movedLine.value = null
      if (isDropped && found) props.editor.connect(found, edgeId)
    })
  ]
}

function isEmptyAt(x: number, y: number) {
  const under = document.elementFromPoint(x, y)
  return !!under?.closest('.vue-flow') && !under.closest('.vue-flow__node:not(.vue-flow__node-groupBox), .vue-flow__panel')
}

// Dragging a wire replaces it. The end nearest to the mouse stays, and the far one comes off. From there
// it's an ordinary new wire, started from the point that stays, while the old one shows dashed. Dropping
// it on the empty canvas cancels, and a right-click there adds a node to end it on.

// The wire's id, while it's dragged.
let replacing: string | null = null
// While a right-click ends the drag, which must not connect to a point nearby.
let placing = false

// A click often moves the mouse a little. A wire that barely moved is left alone.
const WIRE_DRAG = 8
// How close to a point a wire has to be dropped. In px on the screen.
const CONNECTION_RADIUS = 40

function pointOf(edge: Connection, end: 'source' | 'target') {
  const node = wrapper.value?.querySelector(`.vue-flow__node[data-id="${CSS.escape(edge[end])}"]`)
  return node?.querySelector(`.vue-flow__handle.${end}[data-handleid="${CSS.escape(edge[`${end}Handle`])}"]`)
}

function distanceTo(point: Element, { clientX, clientY }: MouseEvent) {
  const { x, y, width, height } = point.getBoundingClientRect()
  return Math.hypot(clientX - x - width / 2, clientY - y - height / 2)
}

function onWirePress(press: PointerEvent) {
  if (press.button !== 0 || pickingFor.value) return
  const edge = props.editor.edges.get((press.target as Element).closest<SVGElement>('.vue-flow__edge')?.dataset.id ?? '')
  const source = edge && pointOf(edge, 'source')
  const target = edge && pointOf(edge, 'target')
  if (!edge || !source || !target) return
  const stays = distanceTo(source, press) <= distanceTo(target, press) ? 'source' : 'target'

  const stops = [
    useEventListener(window, 'pointermove', (event) => {
      if (replacing || Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < WIRE_DRAG) return
      replacing = edge.id
      flow.setEdges(all => all.map(item => item.id === edge.id ? { ...item, class: 'replacing' } : item))
      // Vue Flow starts a wire when a point is pressed.
      const point = stays === 'source' ? source : target
      point.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: event.clientX, clientY: event.clientY }))
    }),
    // A second button sends no pointerdown. Vue Flow would drop the wire when any button goes up.
    useEventListener(window, ['mousedown', 'mouseup'], (event) => {
      if (!replacing || event.button !== 2) return
      event.preventDefault()
      event.stopPropagation()
      if (event.type === 'mouseup') return
      blockContextMenu()

      const { clientX: x, clientY: y } = event
      if (!isEmptyAt(x, y)) return
      placing = true
      document.dispatchEvent(new MouseEvent('mouseup', { clientX: x, clientY: y }))
      placing = false
      finish()
      openAddMenu({ x, y }, { type: stays, nodeId: edge[stays], handleId: edge[`${stays}Handle`] }, edge.id)
    }, { capture: true }),
    // After Vue Flow handled the mouse going up, which comes next.
    useEventListener(window, ['pointerup', 'pointercancel'], () => void setTimeout(finish))
  ]

  function finish() {
    stops.forEach(stop => stop())
    if (!replacing) return
    replacing = null
    sync()
  }
}

// The right-click that ends a wire has its own menu. Some systems only send this event when the button
// goes up, so it's blocked until the next press.
function blockContextMenu() {
  const stopBlocking = useEventListener(window, 'contextmenu', (event) => {
    event.preventDefault()
    event.stopPropagation()
  }, { capture: true })
  useEventListener(window, 'pointerdown', stopBlocking, { capture: true, once: true })
}

// Editing in place

const editingId = shallowRef<string | null>(null)

// Dragging over the text selects it, so the node stays put meanwhile.
watch(editingId, id => flow.setNodes(all => all.map((node) => {
  if (node.id.startsWith(STAND_IN) || (node.draggable === false) === (node.id === id)) return node
  return { ...node, draggable: node.id === id ? false : undefined }
})), { flush: 'sync' })

function renameSelected() {
  if (selectedNodes.value.length === 1) editingId.value = selectedNodes.value[0]!
}

// What belongs to the selected node glows, and an arrow points there when it's off the canvas: the target of a Go to, the
// function of a call, and the calls of a function when it or something in it is selected.

const goTo = computed(() => {
  const node = selectedNodes.value.length === 1 ? props.editor.nodes.get(selectedNodes.value[0]!) : undefined
  return node?.kind === 'goTo' ? node : null
})

function relatedTo(id: string): string[] {
  const { nodes } = props.editor
  const node = nodes.get(id)
  if (node?.kind === 'goTo') return node.target ? [node.target.nodeId] : []
  if (node?.kind === 'functionCall') return [node.functionId]
  const around = functionFor(id, nodes)
  return around ? callsOf(around, nodes) : []
}

// Searching

const searchAt = shallowRef<{ x: number, y: number } | null>(null)
const searchText = ref('')
const matches = computed(() => searchAt.value ? findNodes(props.editor.nodes.values(), searchText.value, props.editor.summaryContext) : [])
const matchesById = computed(() => new Map(matches.value.map(match => [match.node.id, match])))

// At the mouse, inside the canvas element.
function menuPlace() {
  const at = cursor()
  const box = wrapper.value!.getBoundingClientRect()
  return { x: at.x - box.x, y: at.y - box.y }
}

const searchBox = () => wrapper.value?.querySelector('[data-search]')

async function openSearch() {
  if (!searchAt.value) searchText.value = ''
  searchAt.value = menuPlace()
  await nextTick()
  const field = searchBox()?.querySelector('input')
  field?.focus()
  field?.select()
}

// The window of the app has a find of its own, which only sees what is drawn. Opens while typing in a field too.
const { macOS } = useKbd()
useEventListener(window, 'keydown', (event) => {
  const isMeta = macOS.value ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!isMeta || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'f') return
  event.preventDefault()
  if (!anyMenuOpen.value && !document.querySelector('[role=dialog], [role=menu]')) void openSearch()
}, { capture: true })

// Panning, and going somewhere with an arrow, which closes it afterwards.
const keepsSearch = (press: PointerEvent) =>
  press.button === 1 || isSpaceDown.value || !!(press.target as Element).closest('[data-pointer]')

function groupTitle(id: string) {
  const group = props.editor.nodes.get(props.editor.nodes.get(id)?.parentId ?? '')
  return group && nodeTitle(group, props.editor.summaryContext)
}

const glowing = computed(() => searchAt.value
  ? new Set(matchesById.value.keys())
  : new Set(activeId.value ? relatedTo(activeId.value).filter(id => props.editor.nodes.has(id)) : []))

const pointers = computed(() => [...glowing.value].flatMap((id) => {
  const box = boxOf(id)
  const pointer = box && edgePointer(box, { width: width.value, height: height.value }, 28)
  return pointer ? [{ id, ...pointer, title: nodeTitle(props.editor.nodes.get(id)!, props.editor.summaryContext) }] : []
}))

function onPointer(id: string) {
  if (!searchAt.value) return showNode(id)
  searchAt.value = null
  goToNode(id)
}

// Less than this next to the popup isn't enough for a node.
const SHOWN_WIDTH = NODE_SIZE.width + 40

// Moves the canvas, so the node is in the middle of it, or of what the search leaves free.
function showNode(id: string) {
  const { x, y } = props.editor.positions.get(id)!
  const { width: nodeWidth = NODE_SIZE.width, height: nodeHeight = NODE_SIZE.title } = flow.getNode(id)?.measured ?? {}
  const { zoom } = flow.viewport.value
  let aside = 0
  const popup = searchBox()?.getBoundingClientRect()
  if (popup && searchAt.value) {
    const left = popup.x - wrapper.value!.getBoundingClientRect().x
    const right = width.value - left - popup.width
    if (Math.max(left, right) >= SHOWN_WIDTH) aside = left > right ? (left - width.value) / 2 : (left + popup.width) / 2
  }
  void flow.setCenter(x + nodeWidth / 2 - aside / zoom, y + nodeHeight / 2, { zoom, duration: 300 })
}

// Picking the target: the next click on a node chooses it instead of selecting it.
const pickingFor = shallowRef<string | null>(null)

watch(() => goTo.value?.id, (id) => {
  if (id !== pickingFor.value) pickingFor.value = null
})

function onPickClick(event: MouseEvent) {
  if (!pickingFor.value || event.button !== 0) return
  // A press can start panning, so only the click is taken, before Vue Flow selects anything. Nodes can't
  // be dragged or wired meanwhile (see the template), and this covers what else moves on them.
  if (event.type !== 'click' && !(event.target as Element).closest('[data-point], .vue-flow__resize-control')) return
  event.stopPropagation()
  event.preventDefault()
  if (event.type !== 'click') return

  const nodeId = (event.target as Element).closest<HTMLElement>('.vue-flow__node')?.dataset.id
  const target = goToTargets(props.editor, pickingFor.value).find(target => target.nodeId === nodeId)
  if (!target) return
  props.editor.update(pickingFor.value, 'Pick target', node => node.kind === 'goTo'
    ? { ...node, target: { nodeId: target.nodeId, handleId: target.handleId } }
    : node)
  pickingFor.value = null
}

async function pickTarget(id: string) {
  if (props.editor.nodes.get(id)?.kind !== 'goTo') return
  // From its own window, another node can be selected.
  if (goTo.value?.id !== id) select([id])
  await nextTick()
  pickingFor.value = id
}

// The triggers that start a flow

const triggerMenu = shallowRef<{ x: number, y: number } | null>(null)

const triggers = computed(() => {
  const { nodes, edges, positions } = props.editor
  return startingTriggers(nodes.values(), edges.values(), ({ id }) => positions.get(id)!)
    .map(node => ({ node, on: isOn(node.id, nodes) }))
})

function goToNode(id: string) {
  triggerMenu.value = null
  problemMenuOpen.value = false
  programOpen.value = false
  select([id])
  showNode(id)
}

// Problems

const analysis = useAnalysis(props.editor)
const problemMenuOpen = ref(false)
const programOpen = ref(false)
const variablesOpen = ref(false)
const variablesAt = shallowRef<{ x: number, y: number } | null>(null)

function openVariables(at: typeof variablesAt.value = null) {
  variablesAt.value = at
  variablesOpen.value = true
}

const problemCount = computed(() => {
  const counted = analysis.value.problems.filter(({ counts }) => counts)
  const errors = counted.filter(({ severity }) => severity === 'error').length
  return { errors, warnings: counted.length - errors }
})
// A new node is still loose, so that only shows in the list.
const problemsById = computed(() => Map.groupBy(analysis.value.problems.filter(({ code }) => code !== 'notReachable'), ({ nodeId }) => nodeId))

const programShown = ref<'before' | 'after' | 'script'>('after')

function openProgram() {
  problemMenuOpen.value = false
  programOpen.value = true
}

// Running

const { isAvailable: canRun, status: running, byId: statuses, busy: runningBusy, start: startSpace, stop: stopSpace, resume, slowModeOf, setSlowMode } = useRunning()
const runStatus = computed(() => statuses.value.get(props.spaceId))
const isRunning = computed(() => !!runStatus.value && runStatus.value.state !== 'failed')

const writeScript = () => scriptOf({
  space: { id: props.spaceId, name: props.spaceName },
  graph: props.editor.toGraph(),
  paths: props.editor.paths.values()
}, analysis.value)

// Follows the analysis, which waits until the changes pause.
const drawnVersion = shallowRef<string>()
watch([analysis, runStatus, () => props.spaceName], () => {
  if (!runStatus.value) return
  const { translation } = writeScript()
  drawnVersion.value = translation && liveScript(translation).version
}, { immediate: true })

const seenMistakes = ref(0)
watch(() => runStatus.value?.version, () => {
  seenMistakes.value = 0
})
const runBanner = computed(() => bannerOf(runStatus.value, running.value.suspended, drawnVersion.value, seenMistakes.value))

// What is in the way of running it.
function showObstacles() {
  programShown.value = 'script'
  openProgram()
}
function toggleRunning() {
  return isRunning.value ? stopSpace(props.spaceId) : restart()
}
function restart() {
  if (writeScript().translation) return startSpace(props.spaceId)
  showObstacles()
}
function dismissMistake() {
  seenMistakes.value = runStatus.value?.mistakes ?? 0
}

function goToProblem({ nodeId, variableId }: Problem) {
  problemMenuOpen.value = false
  programOpen.value = false
  if (nodeId) return goToNode(nodeId)
  if (variableId) openVariables()
  else settingsOpen.value = true
}

// The space's settings. The sidebar opens them too.

const settingsFor = useSpaceSettings()
const settingsOpen = computed({
  get: () => settingsFor.value === props.spaceId,
  set: open => settingsFor.value = open ? props.spaceId : null
})
onBeforeUnmount(() => {
  if (settingsOpen.value) settingsOpen.value = false
})

// The form beside a node. It closes when another node, or nothing, is selected.

const windows = useDetailsWindows()
const formId = shallowRef<string | null>(null)
const variablesState = computed(() => detailsState(props.editor, null))

watch(activeId, (id) => {
  if (id !== formId.value) formId.value = null
})

function openForm(id: string) {
  select([id])
  // Already in its own window.
  if (windows.focus(id)) return
  formSide.value = sideOf(id)
  formId.value = id
}

// A node inside the canvas element. Follows it while it's dragged.
function boxOf(id: string): Box | null {
  const at = props.editor.positions.get(id)
  if (!at) return null
  const { x, y, zoom } = flow.viewport.value
  const node = flow.getNode(id)
  const position = node?.position ?? at
  return {
    x: x + position.x * zoom,
    y: y + position.y * zoom,
    width: (node?.measured?.width ?? NODE_SIZE.width) * zoom,
    height: (node?.measured?.height ?? NODE_SIZE.title) * zoom
  }
}

// The form goes on the right, or on the left when only that side has room.
const formWidth = useFormWidth()
const formSide = shallowRef<'left' | 'right'>('right')

function sideOf(id: string) {
  const box = boxOf(id)
  const needed = formWidth.value + FORM_GAP + FORM_MARGIN
  return box && box.x + box.width + needed > width.value && box.x >= needed ? 'left' : 'right'
}

function actionsSide(id: string) {
  if (wiring.value || pickingFor.value || (activeId.value !== id && hoveredId.value !== id)) return null
  // A group is under the mouse most of the time, so it has to be selected.
  if (activeId.value !== id && isBox(props.editor.nodes.get(id))) return null
  return formId.value === id ? formSide.value : sideOf(id)
}

const form = computed(() => {
  const node = formId.value && boxOf(formId.value)
  return node ? { id: formId.value!, state: detailsState(props.editor, formId.value, props.spaceId, runStatus.value?.state === 'running'), node } : null
})

function detachForm() {
  const node = props.editor.nodes.get(formId.value ?? '')
  formId.value = null
  if (node) windows.open(props.spaceId, node.id, nodeTitle(node, props.editor.summaryContext))
}

function edit(edit: DetailsEdit) {
  if (edit.type === 'pickTarget') pickTarget(edit.id)
  else if (edit.type === 'showPath') void showPath(edit.id)
  else applyEdit(props.editor, edit)
}

// The buttons below a node act like its right-click menu: on the whole selection if it's in there.
function actionsOf(id: string): NodeAction[] {
  const ids = selectedNodes.value.includes(id) ? selectedNodes.value : [id]
  return nodeActions(ids).flat().map(action => ({
    ...action,
    onSelect() {
      if (!selectedNodes.value.includes(id)) select([id])
      action.onSelect()
    }
  }))
}

const wiring = ref(false)

// As drawn, also while they are dragged. Comments lie behind the wires.
const nodeBoxes = computed(() => flow.getNodes.value
  .filter(node => node.type === 'node')
  .map((node): Box => ({ ...node.position, width: NODE_SIZE.width, height: node.measured?.height ?? NODE_SIZE.title })))

// The wire that follows the mouse. It can start at either end.
function linePath({ fromX, fromY, toX, toY, fromHandle }: ConnectionLineProps) {
  const ends = fromHandle?.type === 'target'
    ? { sourceX: toX, sourceY: toY, targetX: fromX, targetY: fromY }
    : { sourceX: fromX, sourceY: fromY, targetX: toX, targetY: toY }
  return wirePath(ends, nodeBoxes.value)
}

const hoveredId = shallowRef<string | null>(null)

provide(CanvasKey, {
  editingId,
  actionsSide,
  actionsOf,
  glows: id => glowing.value.has(id),
  foundIn: (id, place) => matchesById.value.get(id)?.found.find(text => text.place === place)?.ranges,
  finishEdit(id, text) {
    if (editingId.value === id) editingId.value = null
    if (text === null) return
    if (props.editor.nodes.get(id)?.kind !== 'comment') return props.editor.rename(id, text)
    props.editor.update(id, 'Edit comment', node => node.kind === 'comment' && node.text !== text ? { ...node, text } : node)
  },
  joiningId,
  isOn: id => isOn(id, props.editor.nodes) && !analysis.value.cutOff.has(id),
  smallestGroup: id => props.editor.smallestGroup(id) ?? { width: 0, height: 0 },
  resizeGroup: (id, { x, y, width, height }) => {
    props.editor.resizeGroup(id, { x, y, width, height })
    // Back to its nodes, when it was made too small.
    sync()
  },
  resizeComment(id, box) {
    props.editor.update(id, 'Resize comment', node => node.kind === 'comment'
      ? { ...node, position: { x: box.x, y: box.y }, size: { width: box.width, height: box.height } }
      : node)
  },
  stackEdges(id) {
    const key = id.replace(STAND_IN, '')
    const { nodes, links, edges, summaryContext } = props.editor
    const node = nodes.get(key)
    return {
      above: links.above.get(key),
      below: links.below.get(key),
      hidden: node ? hiddenPoints(node, links, edges, summaryContext) : { input: false, output: false }
    }
  },
  moveLine: onLinePress,
  movingLine,
  toneOf(id) {
    const edge = props.editor.edges.get(id)
    return edge && toneOf(edge)
  },
  breakStack: id => props.editor.breakStack(id),
  nodeBoxes,
  problemsOf: id => problemsById.value.get(id) ?? [],
  screenshotOf: id => props.editor.screenshots.get(id),
  readableIn: id => [...props.editor.variables.values(), ...parametersAround(id, props.editor.nodes)],
  editPoint: (id, pointId, change, dragging) =>
    props.editor.updatePoint(id, pointId, change, dragging ? { mergeKey: `move-point:${pointId}` } : undefined),
  levelPoint,
  seal() {
    guides.value = []
    props.editor.seal()
  },
  summaryContext: props.editor.summaryContext
})

function onNodeDoubleClick({ event, node }: { event: MouseEvent | TouchEvent, node: FlowNode }) {
  const onTitle = event.target instanceof Element && event.target.closest('[data-title]')
  if (onTitle || node.data.node.kind === 'comment') editingId.value = node.id
  // Inside a group is as good as the empty canvas. The new node goes in the group.
  else if (isBox(node.data.node)) openAddMenu('clientX' in event ? { x: event.clientX, y: event.clientY } : undefined)
  else openForm(node.id)
}

// Actions on the selection

function removeSelected() {
  props.editor.remove(selectedNodes.value, selectedEdges.value)
}

function duplicateSelected() {
  if (selectedNodes.value.length) select(props.editor.duplicate(selectedNodes.value, { x: 3 * GRID, y: 3 * GRID }))
}

function nudge(x: number, y: number) {
  props.editor.nudge(selectedNodes.value, { x: x * GRID, y: y * GRID })
}

// Groups

// Dragging a box over several nodes offers to group them. Inside the canvas element.
const selectionMenu = shallowRef<{ x: number, y: number } | null>(null)

function canGroup(ids: string[]) {
  return outermost(ids, props.editor.nodes).length > 1
}

function onSelectionEnd({ clientX, clientY }: MouseEvent) {
  // The box touches a group before it touches what's inside, so a group only counts with all of its nodes.
  const { nodes } = props.editor
  const picked = new Set(selectedNodes.value)
  const ids = [...picked].filter(id => [...withContents([id], nodes)].every(inside => picked.has(inside)))
  if (ids.length < picked.size) select(ids, selectedEdges.value)
  if (!canGroup(ids)) return
  const box = wrapper.value!.getBoundingClientRect()
  selectionMenu.value = { x: clientX - box.x, y: clientY - box.y }
}

watch(flow.viewport, () => selectionMenu.value = null)

function createGroup(kind: 'group' | 'function') {
  selectionMenu.value = null
  const id = kind === 'function' ? props.editor.createFunction(selectedNodes.value) : props.editor.createGroup(selectedNodes.value)
  if (!id) return
  select([id])
  editingId.value = id
}

const canCreateFunction = (ids: string[]) => canBeFunction(ids, props.editor.nodes)

// Copy and paste. The browser's events need no clipboard permission, but a menu can't fire a paste
// event, so the menu pastes what was last copied here.

const copied = shallowRef<Fragment | null>(null)

function copySelected() {
  copied.value = props.editor.copy(selectedNodes.value)
  return fragmentToText(copied.value)
}

// Puts the middle of the pasted nodes at the cursor.
function paste(fragment: Fragment, at = cursor()) {
  // A group's own position says little about where it's drawn.
  const nodes = fragment.nodes.filter(node => node.kind !== 'group')
  const xs = nodes.map(node => node.position.x)
  const ys = nodes.map(node => node.position.y)
  const point = flow.screenToFlowPosition(at)
  // Positions are top left corners, so half a node goes on the far side.
  const offset = {
    x: Math.round(point.x - (Math.min(...xs) + Math.max(...xs) + 200) / 2),
    y: Math.round(point.y - (Math.min(...ys) + Math.max(...ys) + 40) / 2)
  }
  select(props.editor.paste(fragment, offset, groupAt(point, props.editor.boxes, props.editor.nodes)))
}

function copyFromMenu() {
  // Only for pasting into another window, so it doesn't matter if the browser refuses.
  navigator.clipboard?.writeText(copySelected()).catch(() => {})
}

function isTyping() {
  const element = document.activeElement
  return element instanceof HTMLInputElement
    || element instanceof HTMLTextAreaElement
    || (element instanceof HTMLElement && element.isContentEditable)
}

function onCopy(event: ClipboardEvent) {
  if (paused.value || isTyping() || !selectedNodes.value.length) return
  event.clipboardData?.setData('text/plain', copySelected())
  event.preventDefault()
  if (event.type === 'cut') removeSelected()
}

useEventListener(document, 'copy', onCopy)
useEventListener(document, 'cut', onCopy)
useEventListener(document, 'paste', (event: ClipboardEvent) => {
  if (paused.value || isTyping()) return
  const fragment = fragmentFromText(event.clipboardData?.getData('text/plain') ?? '')
  if (!fragment) return
  event.preventDefault()
  paste(fragment)
})
// WebKit (the app on macOS) skips the events above when no text is selected, unless these are cancelled.
useEventListener(document, ['beforecopy', 'beforecut', 'beforepaste'], (event: Event) => {
  if (!paused.value && !isTyping()) event.preventDefault()
})

// View

const animated = { duration: 200 }
// Also how a space opens.
const FIT_ALL = { padding: 0.15, maxZoom: 1 }

function fitAll() {
  void flow.fitView({ ...animated, ...FIT_ALL })
}

// A space opens with everything in view. Vue Flow's own `fit-view` does that once, but the canvas and the
// nodes can get their final size after that. So it fits again on each change, until the user does something.
const nodesReady = useNodesInitialized()
const flowStore = useVueFlowStore()
const stopFitting = watch(
  [nodesReady, () => flowStore.dimensions, () => flow.getNodes.value.map(({ measured }) => `${measured?.width}x${measured?.height}`).join()],
  () => {
    if (nodesReady.value && flowStore.dimensions.width) void flow.fitView(FIT_ALL)
  },
  { flush: 'post' }
)
useEventListener(window, ['pointerdown', 'wheel', 'keydown', 'gesturestart'], () => stopFitting(), { capture: true, once: true, passive: true })

// Also when the app's window changes size, once the canvas has followed.
useEventListener(window, 'resize', useDebounceFn(() => {
  if (flowStore.dimensions.width) void flow.fitView(FIT_ALL)
}, 100))

function fitSelected() {
  if (selectedNodes.value.length) {
    void flow.fitView({ ...animated, padding: 0.3, maxZoom: 1, nodes: selectedNodes.value.map(id => ({ id })) })
  }
}

// Dragging with Space held pans, whatever is under the mouse. So nothing on the canvas gets to see the mouse then.
const isSpaceDown = useSpaceDown(wrapper)
const isPanning = ref(false)

function onPanPress(press: PointerEvent) {
  if (!isSpaceDown.value || press.button !== 0 || !(press.target as Element).closest('.vue-flow')) return
  isPanning.value = true
  const { x, y, zoom } = flow.viewport.value
  const block = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }
  const stops = [
    useEventListener(window, 'pointermove', (event) => {
      event.stopPropagation()
      void flow.setViewport({ x: x + event.clientX - press.clientX, y: y + event.clientY - press.clientY, zoom })
    }, { capture: true }),
    useEventListener(window, ['mousedown', 'click'], block, { capture: true }),
    // The click comes after these.
    useEventListener(window, ['pointerup', 'pointercancel', 'blur'], () => void setTimeout(() => {
      stops.forEach(stop => stop())
      isPanning.value = false
    }), { capture: true })
  ]
  block(press)
}

// WebKit reports a trackpad pinch with its own events, where Chromium sends a wheel with Ctrl.
interface GestureEvent extends UIEvent {
  scale: number
  clientX: number
  clientY: number
}
let pinchStart = 1
useEventListener(wrapper, 'gesturestart', (event: Event) => {
  event.preventDefault()
  pinchStart = flow.viewport.value.zoom
})
useEventListener(wrapper, 'gesturechange', (event: Event) => {
  event.preventDefault()
  const { scale, clientX, clientY } = event as GestureEvent
  const box = wrapper.value!.getBoundingClientRect()
  const { x, y, zoom } = flow.viewport.value
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinchStart * scale))
  const [mouseX, mouseY] = [clientX - box.x, clientY - box.y]
  void flow.setViewport({
    x: mouseX - (mouseX - x) * next / zoom,
    y: mouseY - (mouseY - y) * next / zoom,
    zoom: next
  })
})

// Right-click menu

const menuOpen = ref(false)
const menuTarget = shallowRef<'canvas' | 'nodes' | 'wire'>('canvas')

// Runs before the menu opens. A right-click on something outside the selection selects it first.
function onContextMenu(event: MouseEvent) {
  const target = event.target as Element
  mouse = { x: event.clientX, y: event.clientY }

  const nodeId = target.closest<HTMLElement>('.vue-flow__node')?.dataset.id
  const edgeId = target.closest<SVGElement>('.vue-flow__edge')?.dataset.id
  if (nodeId) {
    if (!selectedNodes.value.includes(nodeId)) select([nodeId])
    menuTarget.value = 'nodes'
  } else if (edgeId) {
    select([], [edgeId])
    menuTarget.value = 'wire'
  } else {
    menuTarget.value = 'canvas'
  }
}

// For the right-click menu and the buttons below a node. They act on the selection.
function nodeActions(ids: string[]): NodeAction[][] {
  const nodes = ids.flatMap(id => props.editor.nodes.get(id) ?? [])
  const single = nodes.length === 1 ? nodes[0]! : null
  const group = single && isBox(single) ? single : null
  const left = outermost(ids, props.editor.nodes).map(node => props.editor.nodes.get(node.parentId ?? '')).find(isBox)
  const runnable = nodes.filter(node => node.kind !== 'comment')
  return [
    [
      ...(single?.kind === 'comment' ? [{ label: 'Edit', icon: 'i-lucide-pencil', kbds: ['F2'], onSelect: renameSelected }] : []),
      ...(single && single.kind !== 'comment'
        ? [
            { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => openForm(single.id) },
            { label: 'Rename', icon: 'i-lucide-text-cursor-input', kbds: ['F2'], onSelect: renameSelected }
          ]
        : []),
      ...(single && canConvert(single)
        ? [{
            label: single.kind === 'if' ? 'Convert to Switch' : 'Convert to If',
            icon: 'i-lucide-arrow-left-right',
            onSelect: () => edit({ type: 'convert', id: single.id })
          }]
        : []),
      ...(runnable.length
        ? [{
            label: runnable.some(node => node.enabled) ? 'Turn off' : 'Turn on',
            icon: 'i-lucide-power',
            kbds: ['E'],
            onSelect: () => props.editor.toggleEnabled(selectedNodes.value)
          }]
        : [])
    ],
    [
      ...(canGroup(ids) ? [{ label: 'Create group', icon: 'i-lucide-group', onSelect: () => createGroup('group') }] : []),
      ...(canGroup(ids) && canCreateFunction(ids) ? [{ label: 'Create function', icon: 'i-lucide-square-function', onSelect: () => createGroup('function') }] : []),
      ...(group?.kind === 'group' && canCreateFunction([group.id])
        ? [{ label: 'Turn into a function', icon: 'i-lucide-square-function', onSelect: () => props.editor.groupToFunction(group.id) }]
        : []),
      ...(group?.kind === 'function' && props.editor.isUsedOutside(group.id)
        ? [{ label: 'Replace with a call', icon: 'i-lucide-unplug', onSelect: () => props.editor.replaceWithCall(group.id) }]
        : []),
      ...(group?.size ? [{ label: 'Fit to nodes', icon: 'i-lucide-shrink', onSelect: () => props.editor.fitGroup(group.id) }] : []),
      ...(group ? [{ label: 'Ungroup', icon: 'i-lucide-ungroup', onSelect: () => select(props.editor.ungroup(group.id)) }] : []),
      ...(left
        ? [{ label: `Remove from ${left.kind}`, icon: 'i-lucide-unlink', onSelect: () => props.editor.leaveGroup(selectedNodes.value) }]
        : [])
    ],
    [
      { label: 'Copy', icon: 'i-lucide-copy', kbds: ['meta', 'C'], onSelect: copyFromMenu },
      {
        label: 'Cut',
        icon: 'i-lucide-scissors',
        kbds: ['meta', 'X'],
        onSelect: () => {
          copyFromMenu()
          removeSelected()
        }
      },
      { label: 'Duplicate', icon: 'i-lucide-copy-plus', kbds: ['meta', 'D'], onSelect: duplicateSelected }
    ],
    [{ label: 'Delete', icon: 'i-lucide-trash-2', kbds: ['delete'], onSelect: removeSelected }]
  ].filter(section => section.length)
}

const menuItems = computed<ContextMenuItem[][]>(() => {
  if (menuTarget.value === 'wire') {
    return [[{ label: 'Delete wire', icon: 'i-lucide-trash-2', kbds: ['delete'], onSelect: removeSelected }]]
  }

  if (menuTarget.value === 'canvas') {
    return [[
      { label: 'Add a node', icon: 'i-lucide-plus', kbds: ['N'], onSelect: () => openAddMenu() },
      { label: 'Paste', icon: 'i-lucide-clipboard-paste', kbds: ['meta', 'V'], disabled: !copied.value, onSelect: () => paste(copied.value!) }
    ], [
      { label: 'Select all', icon: 'i-lucide-square-dashed-mouse-pointer', kbds: ['meta', 'A'], onSelect: selectAll },
      { label: 'Fit everything', icon: 'i-lucide-maximize', kbds: ['shift', '1'], onSelect: fitAll }
    ]]
  }

  return nodeActions(selectedNodes.value)
})

// Shortcuts. defineShortcuts already ignores them while typing in a field.

const helpOpen = ref(false)

// Menus and lists, such as the spaces, use the same keys themselves.
const focused = useActiveElement()
const focusInList = computed(() =>
  !!focused.value?.closest('[role=tree], [role=listbox], [role=combobox], [role=menu], [role=dialog]'))

// Clicking the canvas ends whatever was being typed next to it.
function releaseFocus() {
  const element = document.activeElement
  if (element instanceof HTMLElement && !wrapper.value?.contains(element)) element.blur()
}

// An open popover or menu gets the keys, wherever the focus is. Looked up before anything handles the
// key, since a shortcut that matches would keep Esc from closing it.
const overlayOpen = ref(false)
useEventListener(window, 'keydown', () => {
  overlayOpen.value = !!document.querySelector('[role=dialog], [role=menu], [role=listbox]')
}, { capture: true })

const anyMenuOpen = computed(() => helpOpen.value || recordOpen.value || menuOpen.value || !!addMenu.value || !!functionMenu.value || !!appMenu.value || !!shownPath.value || !!triggerMenu.value || problemMenuOpen.value || programOpen.value || settingsOpen.value)
const paused = computed(() => overlayOpen.value || focusInList.value || anyMenuOpen.value || !!searchAt.value)

function onEscape() {
  if (pickingFor.value) pickingFor.value = null
  else select([])
}

const shortcuts = {
  'n': () => openAddMenu(),
  '/': () => openAddMenu(),
  'delete': removeSelected,
  'backspace': removeSelected,
  'meta_z': () => props.editor.undo(),
  'meta_shift_z': () => props.editor.redo(),
  'meta_d': duplicateSelected,
  'meta_a': selectAll,
  'escape': onEscape,
  'arrowleft': () => nudge(-1, 0),
  'arrowright': () => nudge(1, 0),
  'arrowup': () => nudge(0, -1),
  'arrowdown': () => nudge(0, 1),
  'shift_arrowleft': () => nudge(-5, 0),
  'shift_arrowright': () => nudge(5, 0),
  'shift_arrowup': () => nudge(0, -5),
  'shift_arrowdown': () => nudge(0, 5),
  'f2': renameSelected,
  'e': () => props.editor.toggleEnabled(selectedNodes.value),
  'v': () => openVariables(cursor()),
  'l': () => emit('toggleLog'),
  't': () => triggerMenu.value = menuPlace(),
  'p': () => problemMenuOpen.value = true,
  'meta_,': () => settingsOpen.value = true,
  'meta_0': () => void flow.zoomTo(1, animated),
  '?': () => helpOpen.value = true
}
defineShortcuts(computed(() => paused.value ? {} : shortcuts))
// By key position: Shift+1 types `!` or something else, depending on the keyboard.
defineShortcuts(computed(() => paused.value ? {} : { shift_1: fitAll, shift_2: fitSelected }), { layoutIndependent: true })

// For the windows of single nodes.
defineExpose({ edit, goToNode })

function minimapColor(node: { data: Record<string, unknown> }) {
  const { kind } = (node as unknown as FlowNode).data.node
  return kind === 'group' || kind === 'function' ? 'rgb(255 255 255 / 10%)' : `var(--node-${definitionOf(kind).category})`
}
</script>

<template>
  <UContextMenu
    v-model:open="menuOpen"
    :items="menuItems"
    :content="{ onCloseAutoFocus: (event: Event) => event.preventDefault() }"
  >
    <div
      ref="wrapper"
      class="relative size-full overflow-hidden"
      @pointerdown.capture="releaseFocus(), onPanPress($event)"
      @pointerdown="onWirePress"
      @pointermove="mouse = { x: $event.clientX, y: $event.clientY }"
      @dblclick="onDoubleClick"
      @contextmenu.capture="onContextMenu"
    >
      <VueFlow
        :class="isPanning ? 'cursor-grabbing **:cursor-grabbing!' : isSpaceDown ? 'cursor-grab **:cursor-grab!' : pickingFor ? 'cursor-crosshair **:cursor-crosshair!' : 'cursor-default'"
        :node-types="nodeTypes"
        :edge-types="edgeTypes"
        :fit-view="editor.nodes.size > 0"
        :fit-view-options="FIT_ALL"
        :min-zoom="MIN_ZOOM"
        :max-zoom="MAX_ZOOM"
        :pan-on-drag="pickingFor ? [0, 1] : [1]"
        :pane-drag-threshold="4"
        :nodes-draggable="!pickingFor"
        :nodes-connectable="!pickingFor"
        :pan-on-scroll="true"
        :pan-on-scroll-speed="1"
        :zoom-on-double-click="false"
        :selection-on-drag="!pickingFor"
        :selection-mode="SelectionMode.Partial"
        :selection-key-code="null"
        :multi-selection-key-code="['Shift', 'Meta', 'Control']"
        :delete-key-code="null"
        :pan-activation-key-code="null"
        :connect-on-click="false"
        :connection-radius="CONNECTION_RADIUS"
        :disable-keyboard-a11y="true"
        :nodes-focusable="false"
        :edges-focusable="false"
        attribution-position="bottom-left"
        @pointerdown.capture="onPickClick"
        @mousedown.capture="onPickClick"
        @click.capture="onPickClick"
        @node-drag-start="onDragStart"
        @node-drag="onDrag"
        @node-drag-stop="onDragStop"
        @node-double-click="onNodeDoubleClick"
        @node-mouse-enter="hoveredId = $event.node.id"
        @node-mouse-leave="hoveredId = null"
        @selection-end="onSelectionEnd"
        @connect="onConnect"
        @connect-start="wiring = true"
        @connect-end="onConnectEnd"
      >
        <template #connection-line="line">
          <path
            :d="linePath(line)"
            fill="none"
            :style="{ stroke: 'var(--xy-connectionline-stroke)', strokeWidth: 'var(--xy-connectionline-stroke-width)' }"
          />
        </template>
        <Background
          :gap="2 * GRID"
          :size="1.5"
        />
        <MiniMap
          pannable
          zoomable
          :node-color="minimapColor"
          :node-border-radius="8"
          class="overflow-hidden rounded-lg ring ring-default"
        />
      </VueFlow>

      <div
        v-if="ghost"
        class="pointer-events-none absolute top-0 left-0 z-10 origin-top-left rounded-lg border-2 border-dashed border-primary/60 bg-primary/10"
        :style="{
          width: `${ghost.box.width}px`,
          height: `${ghost.box.height}px`,
          transform: `translate(${flow.viewport.value.x}px, ${flow.viewport.value.y}px) scale(${flow.viewport.value.zoom}) translate(${ghost.box.x}px, ${ghost.box.y}px)`
        }"
        data-ghost
      />

      <svg
        v-if="guides.length"
        class="pointer-events-none absolute top-0 left-0 z-10 size-px overflow-visible stroke-primary"
        data-guides
      >
        <path
          v-for="{ axis, at, from, to } in guides"
          :key="axis"
          :d="guidePath(axis, at, from, to)"
        />
      </svg>

      <svg
        v-if="movedLine"
        class="pointer-events-none absolute top-0 left-0 z-10 size-px origin-top-left overflow-visible"
        :style="{ transform: `translate(${flow.viewport.value.x}px, ${flow.viewport.value.y}px) scale(${flow.viewport.value.zoom})` }"
        data-moved-line
      >
        <path
          :d="`M${movedLine.from.x} ${movedLine.from.y}V${movedLine.to.y}H${movedLine.to.x}`"
          fill="none"
          stroke="white"
          stroke-width="1.5"
          stroke-dasharray="5 4"
        />
        <circle
          v-if="movedLine.isOn"
          :cx="movedLine.to.x"
          :cy="movedLine.to.y"
          r="5"
          fill="white"
        />
      </svg>

      <p
        v-if="!editor.nodes.size && !addMenu"
        class="pointer-events-none absolute inset-0 grid place-items-center text-sm text-dimmed"
      >
        Double-click anywhere to add a node
      </p>

      <CanvasPointer
        v-for="{ id, ...pointer } in pointers"
        :key="id"
        v-bind="pointer"
        @click="onPointer(id)"
      />

      <div
        v-if="pickingFor"
        class="absolute left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-lg bg-elevated py-1 ps-3 pe-1 text-sm shadow-lg ring shadow-black/40 ring-default"
        :class="runBanner ? 'top-14' : 'top-4'"
      >
        Click the node to continue at
        <UButton
          label="Cancel"
          size="xs"
          color="neutral"
          variant="ghost"
          @click="pickingFor = null"
        />
      </div>

      <div
        v-if="isRecording"
        data-recording
        class="absolute left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-lg bg-elevated py-1 ps-3 pe-1 text-sm shadow-lg ring shadow-black/40 ring-default"
        :class="runBanner ? 'top-14' : 'top-4'"
      >
        Recording
        <UButton
          label="Stop"
          size="xs"
          color="neutral"
          variant="soft"
          @click="stopRecording(false)"
        />
        <UButton
          label="Discard"
          size="xs"
          color="neutral"
          variant="ghost"
          @click="stopRecording(true)"
        />
      </div>

      <CanvasRunBanner
        v-if="runBanner"
        class="absolute inset-x-0 top-0 z-10"
        :banner="runBanner"
        :busy="runningBusy.has(spaceId)"
        @start="restart"
        @resume="resume"
        @show="showObstacles"
        @dismiss="dismissMistake"
      />

      <CanvasToolbar
        v-model:variables-open="variablesOpen"
        v-model:variables-at="variablesAt"
        :slow-mode="slowModeOf(spaceId)"
        class="absolute bottom-4 left-1/2 z-10 -translate-x-1/2"
        :can-undo="editor.canUndo"
        :can-redo="editor.canRedo"
        :errors="problemCount.errors"
        :warnings="problemCount.warnings"
        :can-run="canRun"
        :is-running="isRunning"
        :is-run-busy="runningBusy.has(spaceId)"
        @run="toggleRunning"
        @update:slow-mode="setSlowMode(spaceId, $event)"
        @add="openAddMenuInMiddle"
        @undo="editor.undo()"
        @redo="editor.redo()"
        @fit="fitAll"
        @triggers="triggerMenu = { x: width / 2 - 140, y: height / 4 }"
        @problems="problemMenuOpen = true"
        @program="openProgram"
        @settings="settingsOpen = true"
        @help="helpOpen = true"
      >
        <DetailsVariables
          :state="variablesState"
          @edit="edit"
        />
      </CanvasToolbar>

      <CanvasSelectionMenu
        v-if="selectionMenu"
        :x="selectionMenu.x"
        :y="selectionMenu.y"
        :bounds="{ width, height }"
        :can-be-function="canCreateFunction(selectedNodes)"
        @group="createGroup('group')"
        @function="createGroup('function')"
        @close="selectionMenu = null"
      />

      <CanvasAddMenu
        v-if="addMenu"
        :x="addMenu.x"
        :y="addMenu.y"
        :bounds="{ width, height }"
        :wire-from="addMenu.from"
        :in-function="inFunction"
        @pick="pickKind"
        @record="onRecord"
        @close="addMenu = null"
      />

      <CanvasFunctionMenu
        v-if="functionMenu"
        :x="functionMenu.x"
        :y="functionMenu.y"
        :bounds="{ width, height }"
        :functions="callableHere"
        @pick="pickFunction"
        @close="functionMenu = null"
      />

      <CanvasAppMenu
        v-if="appMenu"
        :x="appMenu.x"
        :y="appMenu.y"
        :bounds="{ width, height }"
        @pick="recordIn"
        @close="appMenu = null"
      />

      <CanvasTriggerMenu
        v-if="triggerMenu"
        :x="triggerMenu.x"
        :y="triggerMenu.y"
        :bounds="{ width, height }"
        :triggers="triggers"
        :context="editor.summaryContext"
        @pick="goToNode"
        @close="triggerMenu = null"
      />

      <CanvasSearchMenu
        v-if="searchAt"
        v-model:search="searchText"
        :x="searchAt.x"
        :y="searchAt.y"
        :bounds="{ width, height }"
        :matches="matches"
        :context="editor.summaryContext"
        :group-of="groupTitle"
        :keeps-open="keepsSearch"
        @pick="goToNode"
        @close="searchAt = null"
      />

      <CanvasProblemMenu
        v-if="problemMenuOpen"
        :x="width / 2 - 140"
        :y="height / 4"
        :bounds="{ width, height }"
        :problems="analysis.problems"
        :nodes="editor.nodes"
        :variables="editor.variables"
        :context="editor.summaryContext"
        @pick="goToProblem"
        @program="openProgram"
        @close="problemMenuOpen = false"
      />
    </div>
  </UContextMenu>

  <CanvasNodeForm
    v-if="form"
    :key="form.id"
    :state="form.state"
    :node="form.node"
    :side="formSide"
    :bounds="{ width, height }"
    @edit="edit"
    @detach="detachForm"
    @close="formId = null"
  />

  <CanvasPathOverlay
    v-if="shownPath"
    :view="shownPath"
    @close="shownPath = null"
  />

  <SettingsSpace
    v-model:open="settingsOpen"
    :editor="editor"
  />
  <CanvasProgram
    v-model:open="programOpen"
    v-model:shown="programShown"
    :analysis="analysis"
    :nodes="editor.nodes"
    :context="editor.summaryContext"
    :script="writeScript"
    @pick="goToNode"
    @problem="goToProblem"
  />
  <CanvasShortcuts v-model:open="helpOpen" />
  <CanvasRecordSetup
    v-model:open="recordOpen"
    @start="startRecording"
  />
</template>
