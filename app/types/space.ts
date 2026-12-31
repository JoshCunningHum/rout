// The graph a space stores in the database. See docs/design/node-structure.md.

export interface ScreenPoint {
  x: number
  y: number
}

// Values

export type LiteralValue = string | number | boolean | ScreenPoint

export type Value
  = | { kind: 'literal', value: LiteralValue }
    | { kind: 'variable', variableId: string }
    // Where the cursor is when the node runs.
    | { kind: 'mousePosition' }

export type VariableType = 'text' | 'number' | 'boolean' | 'position'

export interface Variable {
  id: string
  name: string
  type: VariableType
  initial: LiteralValue
}

export type ConditionOperator = '=' | '!=' | '<' | '<=' | '>' | '>='

export interface Condition {
  left: Value
  operator: ConditionOperator
  right: Value
}

export type KeyModifier = 'ctrl' | 'alt' | 'shift' | 'win'
export type MouseButton = 'left' | 'right' | 'middle'

// Actions: one input, one output. These are the only nodes a stack can hold.

interface NodeIdentity<Kind extends string> {
  id: string
  kind: Kind
}

export interface PressKeyAction extends NodeIdentity<'pressKey'> {
  key: string
  modifiers: KeyModifier[]
  holdMs?: Value
}

export interface TypeTextAction extends NodeIdentity<'typeText'> {
  text: Value
}

export interface ClickAction extends NodeIdentity<'click'> {
  button: MouseButton
  count: Value
  // Clicks at the cursor when missing.
  at?: Value
}

export interface MoveMouseAction extends NodeIdentity<'moveMouse'> {
  to: Value
}

export interface DragAction extends NodeIdentity<'drag'> {
  button: MouseButton
  from: Value
  to: Value
}

export interface ScrollAction extends NodeIdentity<'scroll'> {
  direction: 'up' | 'down' | 'left' | 'right'
  amount: Value
}

export interface WaitAction extends NodeIdentity<'wait'> {
  ms: Value
}

export interface SetVariableAction extends NodeIdentity<'setVariable'> {
  variableId: string
  operation: 'set' | 'add'
  value: Value
}

// Code written for one backend; it can't run on the others.
export interface ScriptAction extends NodeIdentity<'script'> {
  backend: 'ahk'
  code: string
}

export type Action
  = | PressKeyAction
    | TypeTextAction
    | ClickAction
    | MoveMouseAction
    | DragAction
    | ScrollAction
    | WaitAction
    | SetVariableAction
    | ScriptAction

// Triggers

// Without an incoming edge, a trigger starts a flow. With one, the flow pauses there until the
// trigger happens. waitTimeoutMS only applies to the second case.
interface TriggerBase<Kind extends string> extends NodeIdentity<Kind> {
  // How long the flow waits for this trigger. If it doesn't happen in time, the flow ends.
  // -1 waits forever, 0 doesn't wait: the input must already be held down.
  waitTimeoutMS: number
}

export interface TriggerKey extends TriggerBase<'triggerKey'> {
  // Neovim key notation: `gd` is g then d, `<C-s>` is Ctrl+S.
  keys: string
}

// In screen pixels. Can be negative: monitors left of or above the main one are.
export interface ScreenRange {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export interface TriggerMouse extends TriggerBase<'triggerMouse'> {
  button: MouseButton
  modifiers: KeyModifier[]
  // Works anywhere on screen when missing.
  range?: ScreenRange
  // true: only inside the range. false: only outside it. Unused without a range.
  insideRange: boolean
}

export type Trigger = TriggerKey | TriggerMouse

// Control flow

export interface IfNode extends NodeIdentity<'if'> {
  condition: Condition
}

export type LoopRepeat
  = | { kind: 'count', count: Value }
    | { kind: 'forever' }
    | { kind: 'while', condition: Condition }

export interface LoopNode extends NodeIdentity<'loop'> {
  repeat: LoopRepeat
}

export type EndNode = NodeIdentity<'end'>

// Continues the flow at another node's input, like an edge without the wire.
export interface GoToNode extends NodeIdentity<'goTo'> {
  // Missing until one is picked, or after the target is deleted.
  target?: { nodeId: string, handleId: string }
}

// Containers

export interface StackNode extends NodeIdentity<'stack'> {
  // Run from first to last.
  items: Action[]
}

export interface FunctionPoint {
  // Also the handle id that edges connect to.
  id: string
  label: string
  // Inputs sit on the left border, outputs on the right.
  direction: 'in' | 'out'
  // Percentage of the box height, 0 to 100.
  offset: number
}

// The box on the canvas. Nodes inside it have its id as their parentId.
export interface FunctionNode extends NodeIdentity<'function'> {
  name: string
  size: { width: number, height: number }
  points: FunctionPoint[]
}

export interface FunctionCallNode extends NodeIdentity<'functionCall'> {
  functionId: string
}

// Graph

export type CanvasNode = (
  | Trigger
  | Action
  | IfNode
  | LoopNode
  | EndNode
  | GoToNode
  | StackNode
  | FunctionNode
  | FunctionCallNode
) & {
  // Relative to the function box when parentId is set.
  position: { x: number, y: number }
  parentId?: string
}

export type NodeKind = CanvasNode['kind']

export interface GraphEdge {
  id: string
  source: string
  sourceHandle: string
  target: string
  targetHandle: string
}

export interface SpaceGraph {
  // Raised when the shape changes, so older graphs can be migrated.
  version: number
  variables: Variable[]
  nodes: CanvasNode[]
  edges: GraphEdge[]
}
