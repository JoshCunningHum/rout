import type { PickBox } from '~/lib/picker/geometry'

// The graph a space stores in the database. See docs/design/node-structure.md.
// Only the kinds the editor can add are here.

// Values. See docs/design/values.md.

export type ValueType = 'text' | 'number' | 'boolean' | 'position' | 'region' | 'color' | 'list' | 'dictionary'

// What a position is measured from. See docs/design/windows-and-screens.md.
export type Origin
  = | { kind: 'screen', screenId: string }
    | { kind: 'window' }
    | { kind: 'desktop' }

export interface PositionLiteral {
  x: number
  y: number
  origin: Origin
}

export interface RegionLiteral {
  left: number
  top: number
  right: number
  bottom: number
  origin: Origin
}

// In the order they were added. `1` and `'1'` are two keys, which an object can't tell apart.
export interface DictionaryLiteral {
  entries: [key: string | number, value: LiteralValue][]
}

export type LiteralValue = string | number | boolean | PositionLiteral | RegionLiteral | DictionaryLiteral | LiteralValue[]

export type Value
  = | { kind: 'literal', type: ValueType, value: LiteralValue }
    | { kind: 'variable', variableId: string }
    | { kind: 'operation', operator: string, operands: Value[] }
    | { kind: 'call', function: string, args: Value[] }
    | { kind: 'condition', condition: Condition }
    // The text as typed. Until there is a formula parser, every formula is saved like this.
    | Draft

export interface Draft {
  kind: 'draft'
  text: string
}

export interface Variable {
  id: string
  name: string
  type: ValueType
  // A dictionary has its lines here as typed, since they are formulas. See `startsOf` in lib/formula/evaluate.ts.
  initial: LiteralValue | Draft
  // What the values of a dictionary can be. Anything when there are none.
  values?: ValueType[]
}

// With a dictionary worked out.
export interface WorkedVariable extends Variable {
  initial: LiteralValue
}

// Conditions. See docs/design/conditions.md.

export type ConditionOperator
  = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'contains' | 'notContains' | 'startsWith' | 'endsWith'

export interface Compare {
  kind: 'compare'
  left: Value
  operator: ConditionOperator
  right: Value
  matchCase: boolean
}

export interface TextMatch {
  compare: 'equals' | 'contains' | 'startsWith' | 'regex'
  text: string
  matchCase: boolean
}

// Everything set in it must match.
export interface WindowMatch {
  title?: TextMatch
  exe?: TextMatch
  class?: TextMatch
}

export type Condition
  // Typed as one line, such as `$health < 30 && !$paused`.
  = | { kind: 'formula', value: Value }
    | Compare
    | { kind: 'activeWindow', windows: WindowMatch[] }
    | { kind: 'group', match: 'all' | 'any' | 'none', conditions: Condition[] }
    // Only in a program: what a node before a trigger sees now. `output` is the one of that node. See lib/analyzer/program.ts.
    | { kind: 'onScreen', nodeId: string, output: string, label: string }

// The id is also the output's handle, so renaming or reordering rows never moves a wire.
export interface Branch {
  id: string
  label?: string
  condition: Condition
}

// Taken when it equals the value of the Switch.
export interface Case {
  id: string
  label?: string
  comparand: Value
  matchCase: boolean
}

// Nodes

interface NodeBase<Kind extends string> {
  id: string
  kind: Kind
  // Shown instead of the kind's name.
  label?: string
  // A disabled node cuts the flow there.
  enabled: boolean
  // On the canvas, also inside a group.
  position: { x: number, y: number }
  // The group it's in.
  parentId?: string
}

export type KeyModifier = 'ctrl' | 'alt' | 'shift' | 'win'
export type MouseButton = 'left' | 'right' | 'middle' | '4' | '5'
export type PressMode = 'down' | 'up'
export type MouseMotion = 'jump' | 'glide' | 'path'

// How the mouse gets there.
interface Moving {
  motion: MouseMotion
  // A recorded path, which is kept while another motion is used. See lib/recording/paths.ts.
  pathId?: string
  // The path starts wherever the mouse is, instead of where it was recorded.
  pathFromCursor?: boolean
}

// Of one key in a recording. What is missing uses the typing settings.
export interface KeyTiming {
  holdMs?: number
  // Until the next key.
  gapMs?: number
}

// Triggers

// Without an incoming edge, a trigger starts a flow. With one, the flow pauses there until the
// trigger happens. waitTimeoutMS only applies to the second case.
interface TriggerBase<Kind extends string> extends NodeBase<Kind> {
  // -1 waits forever, 0 doesn't wait: the input must already be held down.
  waitTimeoutMS: number
}

export interface TriggerKeyNode extends TriggerBase<'triggerKey'> {
  // Neovim key notation: `gd` is g then d, `<C-s>` is Ctrl+S.
  keys: string
}

export interface TriggerMouseNode extends TriggerBase<'triggerMouse'> {
  button: MouseButton
  modifiers: KeyModifier[]
  // Where it works. Anywhere when missing.
  where?: 'anywhere' | 'inside' | 'outside'
  // A region. Kept while unused, so switching back restores it.
  range?: Value
}

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

// Only the part named by `kind` counts. The others are kept, so switching back restores them. Times are
// in the computer's own time zone.
export interface Schedule {
  kind: 'every' | 'daily' | 'once'
  // Worked out again for each interval.
  every: { amount: Value, unit: 'milliseconds' | 'seconds' | 'minutes' | 'hours' }
  // `18:00`
  daily: { time: string, weekdays: Weekday[] }
  // `2027-01-31T18:00`, or empty until one is picked.
  once: string
}

export interface TriggerTimeNode extends TriggerBase<'triggerTime'> {
  schedule: Schedule
}

// Starts when one of the things it looks for appears, and again after that was gone. Only the lists and fields of `look` count.
// The others are kept, so switching back restores them. See docs/design/detection.md, On the screen.
export interface TriggerScreenNode extends TriggerBase<'triggerScreen'>, ScreenshotSetup, Placed {
  look: Sought
  // In ms, from one look to the next.
  every: Value
  images: ImageToFind[]
  texts: TextToFind[]
  pixels: PixelToFind[]
  // For images and texts, the whole screen when missing.
  region?: Value
  where: DetectPixelNode['where']
  at: Value
  matchCase: boolean
  savePositionTo?: string
  saveTextTo?: string
}

// Actions. See docs/design/actions.md.

// The screenshot of an app that each position was picked on, by field. Only to look at, so scripts never have them.
export interface PositionPictures {
  at?: string
  from?: string
  to?: string
}

interface Placed {
  pictures?: PositionPictures
}

export interface ClickNode extends NodeBase<'click'>, Placed {
  button: MouseButton
  count: Value
  // Clicks at the cursor when missing.
  at?: Value
  modifiers: KeyModifier[]
  mode: 'click' | PressMode
  holdMs?: Value
  gapMs?: Value
}

export interface DragNode extends NodeBase<'drag'>, Moving, Placed {
  button: MouseButton
  // Starts at the cursor when missing.
  from?: Value
  to: Value
  modifiers: KeyModifier[]
}

export interface MoveMouseNode extends NodeBase<'moveMouse'>, Moving, Placed {
  to: Value
}

export interface ScrollNode extends NodeBase<'scroll'>, Placed {
  direction: 'up' | 'down' | 'left' | 'right'
  amount: Value
  at?: Value
  modifiers: KeyModifier[]
}

export interface PressKeysNode extends NodeBase<'pressKeys'> {
  // Same notation as TriggerKeyNode.
  keys: string
  mode: 'press' | PressMode
  holdMs?: Value
  gapMs?: Value
  // One for each key, in place of the two above. Changing the keys clears it.
  timings?: KeyTiming[]
}

export interface TypeTextNode extends NodeBase<'typeText'> {
  text: Value
  gapMs?: Value
  method: 'type' | 'paste'
}

export interface WaitNode extends NodeBase<'wait'> {
  ms: Value
}

export interface SetVariableNode extends NodeBase<'setVariable'> {
  // Missing until one is picked.
  variableId?: string
  value: Value
}

export interface LogNode extends NodeBase<'log'> {
  level: 'info' | 'warning' | 'error'
  message: Value
}

export interface FocusWindowNode extends NodeBase<'focusWindow'> {
  // Tried in order.
  find: WindowMatch[]
  waitTimeoutMS: number
}

export interface FocusScreenNode extends NodeBase<'focusScreen'> {
  // By name, as in formulas: `main` is the main screen. Missing until one is picked.
  screen?: string
}

export interface OpenProgramNode extends NodeBase<'openProgram'> {
  path: Value
  args: Value[]
  workingDir?: Value
  waitForExit: boolean
}

export interface RunCommandNode extends NodeBase<'runCommand'> {
  shell: 'cmd' | 'powershell'
  command: Value
  hidden: boolean
  saveOutputTo?: string
  waitTimeoutMS: number
}

export interface OpenUrlNode extends NodeBase<'openUrl'> {
  url: Value
}

export interface KillProcessNode extends NodeBase<'killProcess'> {
  // The program's file name.
  match: { compare: 'equals' | 'contains', text: string }
  // Every match instead of only the first.
  all: boolean
}

// Files. They work on folders too.

interface TransferNode<Kind extends string> extends NodeBase<Kind> {
  from: Value
  to: Value
  // When off, something that is there already means `failed`.
  overwrite: boolean
}

export type CopyPathNode = TransferNode<'copyPath'>
export type MovePathNode = TransferNode<'movePath'>

export interface DeletePathNode extends NodeBase<'deletePath'> {
  // One exact path, without wildcards.
  path: Value
  // Otherwise it goes to the Recycle Bin.
  permanent: boolean
}

export interface CreateFolderNode extends NodeBase<'createFolder'> {
  path: Value
}

export interface ReadFileNode extends NodeBase<'readFile'> {
  path: Value
  // A text variable.
  saveTo?: string
}

export interface WriteFileNode extends NodeBase<'writeFile'> {
  path: Value
  text: Value
  mode: 'replace' | 'append'
}

// Code written for one backend; it can't run on the others.
export interface ScriptNode extends NodeBase<'script'> {
  backend: 'ahk'
  code: string
}

// Detection. See docs/design/detection.md. `screenshotId` and `target` come with screenshots.

export type Sought = 'image' | 'text' | 'pixel'

// Set up on a screenshot. See lib/nodes/detection.ts.
export interface ScreenshotSetup {
  screenshotId?: string
  // What to find, in pixels of the screenshot. Unlike `region`, it isn't a place on the screen.
  target?: PickBox
}

interface DetectionBase<Kind extends string> extends NodeBase<Kind> {
  // -1 looks forever, 0 checks once.
  waitTimeoutMS: number
  // A position variable.
  savePositionTo?: string
}

// Each has its own output, which has the same id. They are looked for from first to last.
export interface ImageToFind extends ScreenshotSetup {
  id: string
  label?: string
  // 0 (exact) to 100.
  tolerance: Value
}

export interface TextToFind {
  id: string
  label?: string
  // A regular expression. Any text counts as found when missing.
  text?: Value
}

export interface DetectImageNode extends DetectionBase<'detectImage'> {
  images: ImageToFind[]
  // The whole screen when missing.
  region?: Value
}

export interface PixelToFind {
  id: string
  label?: string
  color: Value
  tolerance: Value
}

// Its screenshot is only there to take colors from, so there is never a `target`.
export interface DetectPixelNode extends DetectionBase<'detectPixel'>, Placed, ScreenshotSetup {
  pixels: PixelToFind[]
  // All of them are looked for at `at`, or anywhere in `region`. The other one is kept.
  where: 'point' | 'area'
  at: Value
  region?: Value
}

export interface DetectTextNode extends DetectionBase<'detectText'>, ScreenshotSetup {
  texts: TextToFind[]
  region?: Value
  matchCase: boolean
  // A text variable.
  saveTextTo?: string
}

// Control flow

export interface IfNode extends NodeBase<'if'> {
  // Checked from first to last. `else` is always there and isn't stored.
  branches: Branch[]
}

export interface SwitchNode extends NodeBase<'switch'> {
  value: Value
  cases: Case[]
}

export interface LoopNode extends NodeBase<'loop'> {
  // `count` and `condition` are kept while unused, so switching back restores them.
  repeat: {
    kind: 'count' | 'forever' | 'while'
    count: Value
    condition: Condition
  }
}

export type EndNode = NodeBase<'end'>

// Continues the flow at another node's input, like an edge without the wire.
export interface GoToNode extends NodeBase<'goTo'> {
  // Missing until one is picked, or after the target is deleted.
  target?: { nodeId: string, handleId: string }
}

// Notes

export interface CommentNode extends NodeBase<'comment'> {
  text: string
  size: { width: number, height: number }
}

export type GroupColor = 'red' | 'orange' | 'yellow' | 'green' | 'teal' | 'blue' | 'purple' | 'pink'

// Only a box on the canvas. It fits its nodes. One that is off turns off everything inside.
export interface GroupNode extends NodeBase<'group'> {
  // Gray when missing.
  color?: GroupColor
  // The smallest it gets, starting at `position`. Set with the handles.
  size?: { width: number, height: number }
}

// Functions

export interface FunctionPoint {
  // The handle edges connect to, on the box and on every call.
  id: string
  label: string
  // Inputs are on the left border, and outputs on the right.
  direction: 'in' | 'out'
  // How far down the border it is, in percent.
  offset: number
}

// A box like a group, whose nodes can be used again by calling it. The label is its name.
export interface FunctionNode extends NodeBase<'function'> {
  color?: GroupColor
  size?: { width: number, height: number }
  points: FunctionPoint[]
  // What each call gives it. Only formulas directly in the function can read them.
  parameters?: Variable[]
}

export interface FunctionCallNode extends NodeBase<'functionCall'> {
  functionId: string
  // By the id of the parameter. One that is missing has its starting value.
  values?: Record<string, Value>
}

// Graph

// A space's own version of some settings. One that is missing is off, until there is a settings page to
// set it for every space. See docs/design/settings.md, Per space.
export interface SpaceOverrides {
  // Running flows stop when a window breaks the rule.
  unexpectedWindow?: { mode: 'allow' | 'deny', titles: TextMatch[] }
  // A region. Clicks outside it are skipped.
  clickRegion?: Value
  // Exported files don't have the log.
  leaveOutLog?: true
  // The log is emptied when a flow ends and no other one is running.
  clearLog?: true
  // While a flow is running, a note on the main screen says so.
  overlay?: OverlayPlace
  // How pictures of the screen are taken for what is looked for. The standard way when missing. See docs/design/detection.md,
  // Capturing.
  capture?: Partial<Record<Sought, 'duplication'>>
}

export type OverlayPlace = 'topLeft' | 'top' | 'topRight' | 'bottomLeft' | 'bottom' | 'bottomRight'

export type CanvasNode
  = | TriggerKeyNode
    | TriggerMouseNode
    | TriggerTimeNode
    | TriggerScreenNode
    | ClickNode
    | DragNode
    | MoveMouseNode
    | ScrollNode
    | PressKeysNode
    | TypeTextNode
    | DetectImageNode
    | DetectPixelNode
    | DetectTextNode
    | WaitNode
    | IfNode
    | SwitchNode
    | LoopNode
    | GoToNode
    | EndNode
    | SetVariableNode
    | LogNode
    | FocusWindowNode
    | FocusScreenNode
    | OpenProgramNode
    | OpenUrlNode
    | KillProcessNode
    | RunCommandNode
    | CopyPathNode
    | MovePathNode
    | DeletePathNode
    | CreateFolderNode
    | ReadFileNode
    | WriteFileNode
    | ScriptNode
    | CommentNode
    | GroupNode
    | FunctionNode
    | FunctionCallNode

export type NodeKind = CanvasNode['kind']

export type NodeOf<Kind extends NodeKind> = Extract<CanvasNode, { kind: Kind }>

export interface GraphEdge {
  id: string
  source: string
  sourceHandle: string
  target: string
  targetHandle: string
  // Drawn as two nodes snapped together, without a wire.
  stacked?: boolean
}

export interface SpaceGraph {
  // Raised when the shape changes, so older graphs can be migrated.
  version: number
  variables: Variable[]
  nodes: CanvasNode[]
  edges: GraphEdge[]
  // The triggers only work while one of these is active. Everywhere when missing.
  onlyIn?: WindowMatch[]
  overrides?: SpaceOverrides
}
