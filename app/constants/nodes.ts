import type { Action, NodeKind } from '~/types/space'

// Version written to new graphs (SpaceGraph.version).
export const GRAPH_VERSION = 1

// Smallest gap in px between two points on the same side of a function box.
export const FUNCTION_POINT_MIN_GAP = 10

// The nodes a stack can hold: exactly one input and one output. Keyed by kind, so a new action
// that is missing here is a type error.
const STACKABLE: Record<Action['kind'], true> = {
  pressKey: true,
  typeText: true,
  click: true,
  moveMouse: true,
  drag: true,
  scroll: true,
  wait: true,
  setVariable: true,
  script: true
}

export const STACKABLE_KINDS = Object.keys(STACKABLE) as Action['kind'][]

// Groups for the UI, in display order. Not saved in the graph, so they can change freely.
export const NODE_CATEGORIES = [
  { id: 'trigger', label: 'Triggers' },
  { id: 'keyboard', label: 'Keyboard' },
  { id: 'mouse', label: 'Mouse' },
  { id: 'flow', label: 'Flow' },
  { id: 'data', label: 'Data' },
  { id: 'group', label: 'Groups' },
  { id: 'script', label: 'Script' }
] as const

export type NodeCategory = typeof NODE_CATEGORIES[number]['id']

export const NODE_CATEGORY: Record<NodeKind, NodeCategory> = {
  triggerKey: 'trigger',
  triggerMouse: 'trigger',
  pressKey: 'keyboard',
  typeText: 'keyboard',
  click: 'mouse',
  moveMouse: 'mouse',
  drag: 'mouse',
  scroll: 'mouse',
  wait: 'flow',
  if: 'flow',
  loop: 'flow',
  goTo: 'flow',
  end: 'flow',
  setVariable: 'data',
  stack: 'group',
  function: 'group',
  functionCall: 'group',
  script: 'script'
}
