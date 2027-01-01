import type { Node } from '@xyflow/vue'
import type { InjectionKey, Ref } from 'vue'
import type { Range } from '~/lib/editor/search'
import type { Box } from '~/lib/editor/stacks'
import type { Problem } from '~/lib/analyzer/problems'
import type { Screenshot } from '~/lib/nodes/detection'
import type { SummaryContext } from '~/lib/nodes/registry'
import type { ReadVariable } from '~/lib/nodes/variables'
import type { CanvasNode, FunctionPoint, GraphEdge } from '~/types/space'

// What Vue Flow holds for each node: ours, untouched, plus its own position and selection.
export type FlowNode = Node<{ node: CanvasNode }>

export interface NodeAction {
  label: string
  icon: string
  kbds?: string[]
  onSelect: () => void
}

// What SpaceCanvas shares with the nodes on it.
export interface CanvasContext {
  // The node whose title, or text for a comment, is being edited in place.
  editingId: Readonly<Ref<string | null>>
  // Null leaves it as it was.
  finishEdit: (id: string, text: string | null) => void
  // Whether it's what the search found, or belongs to what is selected: the target of a Go to, the function of a call, or a
  // call of the function.
  glows: (id: string) => boolean
  // Which letters the search found, by the `place` of a text in lib/editor/search.ts.
  foundIn: (id: string, place: string) => readonly Range[] | undefined
  // The side the buttons below a node are on, which is where its form opens. Null while they're hidden.
  actionsSide: (id: string) => 'left' | 'right' | null
  actionsOf: (id: string) => NodeAction[]
  // The stacked edges of a node, when something is snapped to its top or bottom, and whether that hides its points.
  stackEdges: (id: string) => { above?: GraphEdge, below?: GraphEdge, hidden: { input: boolean, output: boolean } }
  breakStack: (edgeId: string) => void
  // The dashed line of a stacked edge. Pressing it moves one end to another point, and this is the edge meanwhile.
  moveLine: (press: PointerEvent, edgeId: string, end: 'source' | 'target') => void
  movingLine: Readonly<Ref<string | null>>
  // Whether an edge comes from an output that says if it worked.
  toneOf: (edgeId: string) => string | undefined
  // Whether it and every group around it is on, and it isn't cut off by a node that is off.
  isOn: (id: string) => boolean
  // The group that gets the dragged nodes when they are dropped.
  joiningId: Readonly<Ref<string | null>>
  // The size that just fits what's in a group.
  smallestGroup: (id: string) => { width: number, height: number }
  resizeGroup: (id: string, box: Box) => void
  // While dragging, the changes are one step to undo until seal().
  editPoint: (id: string, pointId: string, change: Partial<Pick<FunctionPoint, 'label' | 'offset'>>, dragging?: boolean) => void
  // How far from the top of its function a dragged point goes, which can be level with what it's wired to.
  levelPoint: (id: string, pointId: string, top: number) => number
  seal: () => void
  resizeComment: (id: string, box: { x: number, y: number, width: number, height: number }) => void
  // Where the nodes are, for wires that go around them.
  nodeBoxes: Readonly<Ref<Box[]>>
  // What is wrong in a node, errors first.
  problemsOf: (id: string) => Problem[]
  // The variables, and the parameters of the function around it.
  readableIn: (id: string) => ReadVariable[]
  screenshotOf: (id: string) => Screenshot | undefined
  summaryContext: SummaryContext
}

export const CanvasKey: InjectionKey<CanvasContext> = Symbol('canvas')

export function useCanvas(): CanvasContext {
  const canvas = inject(CanvasKey)
  if (!canvas) throw new Error('useCanvas() only works inside SpaceCanvas')
  return canvas
}
