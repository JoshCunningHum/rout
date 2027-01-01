// Version written to new graphs (SpaceGraph.version). See lib/spaces/upgrade.ts.
export const GRAPH_VERSION = 2

// The dots of the background are two of these apart, and an arrow key moves nodes by one. In px.
export const GRID = 10

// How CanvasNode.vue draws a node, in px. Stacks need it to place the nodes below each other.
export const NODE_SIZE = { width: 200, title: 40, row: 20, end: 10 }

// Around the nodes in a group, and more on top for its name. In px.
export const GROUP_SPACE = { padding: 20, title: 24 }

// Inside a function box: room at the sides for the names of its points, and where those can be. In px.
export const FUNCTION_POINT = { side: 64, top: 52, bottom: 20, gap: 24 }

// A function without nodes.
export const FUNCTION_SIZE = { width: 400, height: 200 }

// Between a node and its form, and between the form and the edges of the canvas. In px on the screen.
export const FORM_GAP = 16
export const FORM_MARGIN = 8

// How far the lower part moves down when a stack is broken, so the split shows.
export const BREAK_GAP = 20

// Groups for the UI, in display order. Not saved in the graph, so they can change freely. Each has a
// color in main.css, and lib/nodes/registry.ts says which kinds belong to it.
export const NODE_CATEGORIES = [
  { id: 'trigger', label: 'Triggers' },
  { id: 'mouse', label: 'Mouse' },
  { id: 'keyboard', label: 'Keyboard' },
  { id: 'detection', label: 'Detection' },
  { id: 'flow', label: 'Flow' },
  { id: 'data', label: 'Data' },
  { id: 'windows', label: 'Windows' },
  { id: 'system', label: 'System' },
  { id: 'files', label: 'Files' },
  { id: 'groups', label: 'Groups' },
  { id: 'script', label: 'Script' },
  { id: 'notes', label: 'Notes' }
] as const

export type NodeCategory = typeof NODE_CATEGORIES[number]['id']
