import type { NodeCategory } from '~/constants/nodes'
import type { FormulaType } from '~/lib/formula/functions'
import type { CanvasNode, FunctionNode, FunctionPoint, KeyModifier, MouseButton, NodeKind, NodeOf, Value, ValueType, Variable } from '~/types/space'
import { LEAST_MS, newSchedule, scheduleText, WEEKDAYS } from './schedule'
import { findOf, isAtPoint, isDetection, soughtIn, soughtList, type DetectionNode } from './sought'
import { conditionLabel, conditionSummary, draft, emptyCondition, screenText, valueText, windowText } from './values'
import { literalText } from './variables'

// The single place that describes each kind of node. Adding a kind means adding its type to
// types/space.ts and one entry here: the canvas, the add menu and the details panel read the rest.

// A point of a node, for its outputs as well as its inputs.
export interface NodeOutput {
  // The handle edges connect to.
  id: string
  label: string
  // Colors its point and wire, for an output that says whether it worked.
  tone?: 'success' | 'failure'
}

export interface ChoiceOption {
  value: string
  label: string
  // Shown instead of the label, which becomes a tooltip.
  icon?: string
  short?: string
}

export interface NodeField {
  // Where the value is in the node. Dots go deeper: `repeat.count`.
  path: string
  label: string
  input:
    | 'text' | 'number' | 'choice' | 'switch' | 'keys' | 'variable' | 'node' | 'branches'
    // Formulas. The ones after the first have help for one type of value.
    | 'formula' | 'numberFormula' | 'position' | 'region' | 'color' | 'program' | 'condition'
    // The path of a file or folder, with a button for each way in `browse`.
    | 'path'
    // The file name of a program.
    | 'programName'
    | 'time' | 'dateTime'
    // Several formulas, each of the type in `wants`.
    | 'formulas'
    // Ways to find a window.
    | 'windows'
    // One of the connected screens.
    | 'screen'
    | 'regex'
    // One of the colors in `options`.
    | 'swatch'
    // The points of a function, and which one a call uses.
    | 'points' | 'function'
    // The values that each call gives a function.
    | 'parameters'
    // What a recording kept.
    | 'mousePath' | 'timings'
    // The images, texts or pixels to look for, and the dialog to set them up in.
    | 'detectionSetup'
  // For numbers.
  min?: number
  max?: number
  step?: number
  // For `formula`: the type it has to give. Any type without it.
  wants?: FormulaType
  // For a dictionary: what its values have to be.
  wantsValues?: ValueType[]
  // For `variable`: the type it has to be, also for one created here. Without it, a new one follows the
  // node's value.
  creates?: ValueType
  // For `choice` and `swatch`.
  options?: ChoiceOption[]
  // For `choice`: the value is a list, and any number of options can be picked.
  multiple?: boolean
  // For `text`: more than one line.
  multiline?: boolean
  // For `text`: shown in the code font.
  code?: boolean
  // For `path`.
  browse?: ('file' | 'folder' | 'newFile')[]
  // What is wrong with leaving it empty. Without it, empty isn't a mistake.
  required?: string
  // For formulas: what else is wrong with plain text. What a formula gives isn't known yet.
  literal?: (text: string) => string | undefined
  // A short note under the field.
  help?: string
  // For formulas: what shows while it's empty.
  placeholder?: string
  // The value can be left out.
  optional?: boolean
  // Shown only when this holds.
  when?: (node: CanvasNode) => boolean
}

// A piece of a summary. One with a `path` is the position in that field.
export interface SummaryPart {
  text: string
  path?: string
}

// What a node needs to know about the rest of the space.
export interface SummaryContext {
  variableName: (id: string) => string | undefined
  nodeTitle: (id: string) => string | undefined
  functionOf: (id: string) => FunctionNode | undefined
}

const NO_CONTEXT: SummaryContext = { variableName: () => undefined, nodeTitle: () => undefined, functionOf: () => undefined }

export interface NodeDefinition<Node extends CanvasNode = CanvasNode> {
  label: string
  icon: string
  category: NodeCategory
  // Left out of the add menu, since it's made in another way.
  hidden?: boolean
  // More words to find it by in the add menu.
  keywords?: string
  // The kind's own fields for a new node.
  defaults: () => Omit<Node, 'id' | 'kind' | 'label' | 'enabled' | 'position'>
  inputs: (node: Node, context: SummaryContext) => NodeOutput[]
  outputs: (node: Node, context: SummaryContext) => NodeOutput[]
  // One line at most. Empty shows nothing.
  summary: (node: Node, context: SummaryContext) => string
  // The same in parts, for nodes that say where something is. The canvas shows those places as icons.
  parts?: (node: Node) => SummaryPart[]
  fields: NodeField[]
  // The ones of each item in a list, with the name of that item. `detectionSetup` shows them.
  itemFields?: (node: Node) => { name: string, fields: NodeField[] }[]
}

const IN = (): NodeOutput[] => [{ id: 'in', label: 'In' }]
const out = (): NodeOutput[] => [{ id: 'out', label: 'Done' }]
const outOrFailed = (): NodeOutput[] => [
  { id: 'out', label: 'Done', tone: 'success' },
  { id: 'failed', label: 'Failed', tone: 'failure' }
]
const NOT_FOUND: NodeOutput = { id: 'notFound', label: 'Not found', tone: 'failure' }

// What each image, text or pixel of a detection node is called.
export function soughtNames(node: DetectionNode): string[] {
  const find = findOf(node)
  if (find.kind === 'detectImage') return find.images.map(({ label }, index) => label || `Image ${index + 1}`)
  if (find.kind === 'detectText') return find.texts.map(({ label, text }) => label || valueText(text) || 'Any text')
  return find.pixels.map(({ label, color }, index) => label || valueText(color) || `Pixel ${index + 1}`)
}

// One for each, in the order they are looked for. A trigger only goes on when something is found.
function foundOutputs(node: DetectionNode): NodeOutput[] {
  const { items } = soughtList(node)
  const names = items.length === 1 ? [items[0]!.label || 'Found'] : soughtNames(node)
  const found = items.map(({ id }, index): NodeOutput => ({ id, label: names[index]!, tone: 'success' }))
  return node.kind === 'triggerScreen' ? found : [...found, NOT_FOUND]
}

// The same fields for each item in the list.
const SOUGHT = { images: 'Image', texts: 'Text', pixels: 'Pixel' }
function soughtFields(node: DetectionNode) {
  const { path: list, items } = soughtList(node)
  return items.map(({ label }, index) => ({
    name: label || `${SOUGHT[list]} ${index + 1}`,
    fields: ITEM_FIELDS[list].map((field): NodeField => ({ ...field, path: `${list}.${index}.${field.path}` }))
  }))
}

// The colors, the texts, and where. Several of them are named by the outputs.
function soughtParts(node: DetectionNode): SummaryPart[] {
  const find = findOf(node)
  const only = find.kind === 'detectText' ? find.texts.map(({ text }) => text) : find.kind === 'detectPixel' ? find.pixels.map(({ color }) => color) : []
  return [
    ...(only.length === 1 ? words(valueText(only[0])) : []),
    ...(isAtPoint(node) ? placed('at', 'at', 'at' in node ? node.at : undefined) : words(prefixed('in', node.region)))
  ]
}

// In the order they have on the border.
const pointsOf = (node: FunctionNode | undefined, direction: FunctionPoint['direction']): NodeOutput[] =>
  (node?.points ?? []).filter(point => point.direction === direction).sort((a, b) => a.offset - b.offset)
    .map(({ id, label }) => ({ id, label }))

export const choices = (options: Record<string, string>, icons: Record<string, string> = {}): ChoiceOption[] =>
  Object.entries(options).map(([value, label]) => ({ value, label, icon: icons[value] }))

const colorField: NodeField = { path: 'color', label: 'Color', input: 'swatch', optional: true, options: choices({ gray: 'Gray', red: 'Red', orange: 'Orange', yellow: 'Yellow', green: 'Green', teal: 'Teal', blue: 'Blue', purple: 'Purple', pink: 'Pink' }) }

const BUTTONS: Record<MouseButton, string> = { left: 'Left', right: 'Right', middle: 'Middle', 4: 'Button 4', 5: 'Button 5' }
const MODIFIERS: Record<KeyModifier, string> = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', win: 'Win' }
const buttonField: NodeField = {
  path: 'button',
  label: 'Button',
  input: 'choice',
  // A list, since an object would put 4 and 5 first.
  options: [
    { value: 'left', label: 'Left', icon: 'i-lucide-mouse-left' },
    { value: 'right', label: 'Right', icon: 'i-lucide-mouse-right' },
    // Its line is the wheel.
    { value: 'middle', label: 'Middle', icon: 'i-lucide-mouse' },
    { value: '4', label: 'Mouse Button 4', short: 'MB4' },
    { value: '5', label: 'Mouse Button 5', short: 'MB5' }
  ]
}
const modifiersField: NodeField = { path: 'modifiers', label: 'Held keys', input: 'choice', options: choices(MODIFIERS), multiple: true }
const hasPath = (node: CanvasNode) => 'pathId' in node && !!node.pathId
const followsPath = (node: CanvasNode) => hasPath(node) && 'motion' in node && node.motion === 'path'
const MOTIONS = { jump: 'Jump', glide: 'Glide' }
const motionFields: NodeField[] = [
  { path: 'motion', label: 'Motion', input: 'choice', options: choices(MOTIONS), when: node => !hasPath(node) },
  { path: 'motion', label: 'Motion', input: 'choice', options: choices({ ...MOTIONS, path: 'Recorded path' }), when: hasPath },
  { path: 'pathId', label: 'Path', input: 'mousePath' },
  { path: 'pathFromCursor', label: 'Start at the cursor', input: 'switch', help: 'When off, it starts where it was recorded', when: followsPath }
]
const holdField: NodeField = { path: 'holdMs', label: 'Hold (ms)', input: 'numberFormula', min: 0, step: 10, optional: true }
const gapField: NodeField = { path: 'gapMs', label: 'Gap (ms)', input: 'numberFormula', min: 0, step: 10, optional: true }
const hasNoTimings = (node: CanvasNode) => !('timings' in node && node.timings)
const timeoutField: NodeField = { path: 'waitTimeoutMS', label: 'Wait up to (ms)', input: 'number', min: -1, help: '-1 waits forever, 0 doesn\'t wait' }
const isEvery = (holds: (unit: NodeOf<'triggerTime'>['schedule']['every']['unit']) => boolean) => (node: CanvasNode) =>
  node.kind === 'triggerTime' && node.schedule.kind === 'every' && holds(node.schedule.every.unit)
const setupField: NodeField = { path: 'setup', label: 'Setup', input: 'detectionSetup' }
const regionField: NodeField = { path: 'region', label: 'Where to look', input: 'region', optional: true }
const toleranceField: NodeField = { path: 'tolerance', label: 'Tolerance (0 to 100)', input: 'numberFormula', min: 0, max: 100 }
const ITEM_FIELDS: Record<keyof typeof SOUGHT, NodeField[]> = {
  images: [toleranceField],
  texts: [{ path: 'text', label: 'Text to find (regex)', input: 'regex', optional: true }],
  pixels: [{ path: 'color', label: 'Color', input: 'color' }, toleranceField]
}
const looksFor = (...kinds: string[]) => (node: CanvasNode) => isDetection(node) && kinds.includes(soughtIn(node))
// For a pixel, either a point or an area.
const pixelPlaceFields: NodeField[] = [
  { path: 'where', label: 'Where', input: 'choice', options: choices({ point: 'Point', area: 'Area' }), when: looksFor('pixel') },
  { path: 'at', label: 'At', input: 'position', when: node => isDetection(node) && isAtPoint(node) },
  { path: 'region', label: 'Where to look', input: 'region', when: node => looksFor('pixel')(node) && !isAtPoint(node as DetectionNode) }
]
const matchCaseField: NodeField = { path: 'matchCase', label: 'Match case', input: 'switch', when: looksFor('text') }
const saveTextField: NodeField = { path: 'saveTextTo', label: 'Save text to', input: 'variable', creates: 'text', optional: true, when: looksFor('text') }
const savePositionField: NodeField = { path: 'savePositionTo', label: 'Save position to', input: 'variable', creates: 'position', optional: true }

// `Ctrl + Shift + Left`
function pressed(modifiers: KeyModifier[], button: MouseButton) {
  return [...modifiers.map(modifier => MODIFIERS[modifier]), BUTTONS[button]].join(' + ')
}

// `prefix value`, or nothing when the value is empty.
function prefixed(prefix: string, value: Value | undefined) {
  const text = valueText(value)
  return text && `${prefix} ${text}`
}

function transferText(from: Value, to: Value) {
  return [valueText(from), valueText(to)].filter(Boolean).join(' to ')
}

const prefixedName = (prefix: string, name: string | undefined) => name ? `${prefix} $${name}` : ''

// Anything else could open a file or start a program.
const urlProblem = (url: string) => /^https?:\/\/[^\s/]/i.test(url) ? undefined : 'Start with http:// or https://'

function deleteProblem(path: string) {
  if (!path.trim()) return 'Pick what to delete'
  if (/[*?]/.test(path)) return 'Use one exact path, without * or ?'
  // `C:\`, `\`, or a whole share on the network.
  if (/^([a-z]:)?[\\/\s]*$/i.test(path) || /^[\\/]{2}[^\\/]+[\\/]+[^\\/]*[\\/]*$/.test(path)) return 'This is a whole drive'
}

function joined(...parts: string[]) {
  return parts.filter(Boolean).join(' ')
}

// Where something is, or nothing when the value is empty.
function placed(prefix: string, path: string, value: Value | undefined): SummaryPart[] {
  const text = valueText(value)
  return text ? [{ text: prefix }, { text, path }] : []
}

const words = (...parts: string[]): SummaryPart[] => parts.filter(Boolean).map(text => ({ text }))
const inParts = <Node extends CanvasNode>(parts: (node: Node) => SummaryPart[]) =>
  ({ parts, summary: (node: Node) => joined(...parts(node).map(({ text }) => text)) })

export const NODES: { [Kind in NodeKind]: NodeDefinition<NodeOf<Kind>> } = {
  triggerKey: {
    label: 'Key trigger',
    icon: 'i-lucide-keyboard',
    category: 'trigger',
    keywords: 'hotkey shortcut start',
    defaults: () => ({ keys: '', waitTimeoutMS: -1 }),
    inputs: IN,
    outputs: out,
    summary: node => node.keys,
    fields: [{ path: 'keys', label: 'Keys', input: 'keys' }, timeoutField]
  },
  triggerMouse: {
    label: 'Mouse trigger',
    icon: 'i-lucide-mouse',
    category: 'trigger',
    keywords: 'button click start',
    defaults: () => ({ button: 'left', modifiers: [], where: 'anywhere', waitTimeoutMS: -1 }),
    inputs: IN,
    outputs: out,
    summary: node => joined(
      pressed(node.modifiers, node.button),
      node.where === 'inside' ? prefixed('in', node.range) : node.where === 'outside' ? prefixed('outside', node.range) : ''
    ),
    fields: [
      buttonField,
      modifiersField,
      { path: 'where', label: 'Where', input: 'choice', options: choices({ anywhere: 'Anywhere', inside: 'Inside', outside: 'Outside' }) },
      { path: 'range', label: 'Area', input: 'region', when: node => node.kind === 'triggerMouse' && !!node.where && node.where !== 'anywhere' },
      timeoutField
    ]
  },

  triggerTime: {
    label: 'Time trigger',
    icon: 'i-lucide-alarm-clock',
    category: 'trigger',
    keywords: 'schedule clock every daily date timer start',
    defaults: () => ({ schedule: newSchedule(), waitTimeoutMS: -1 }),
    inputs: IN,
    outputs: out,
    summary: node => scheduleText(node.schedule),
    fields: [
      { path: 'schedule.kind', label: 'When', input: 'choice', options: choices({ every: 'Every', daily: 'Daily', once: 'Once' }) },
      { path: 'schedule.every.amount', label: 'Every', input: 'numberFormula', min: 1, when: isEvery(unit => unit !== 'milliseconds') },
      { path: 'schedule.every.amount', label: 'Every', input: 'numberFormula', min: LEAST_MS, step: 10, when: isEvery(unit => unit === 'milliseconds') },
      { path: 'schedule.every.unit', label: 'Unit', input: 'choice', options: choices({ milliseconds: 'ms', seconds: 'Seconds', minutes: 'Minutes', hours: 'Hours' }), when: isEvery(() => true) },
      { path: 'schedule.daily.time', label: 'At', input: 'time', required: 'Pick a time', when: node => node.kind === 'triggerTime' && node.schedule.kind === 'daily' },
      { path: 'schedule.daily.weekdays', label: 'On', input: 'choice', multiple: true, required: 'Pick at least one day', options: choices(WEEKDAYS), when: node => node.kind === 'triggerTime' && node.schedule.kind === 'daily' },
      { path: 'schedule.once', label: 'On', input: 'dateTime', when: node => node.kind === 'triggerTime' && node.schedule.kind === 'once' },
      timeoutField
    ]
  },

  triggerScreen: {
    label: 'On screen',
    icon: 'i-lucide-scan-eye',
    category: 'trigger',
    keywords: 'trigger image text pixel color detect appear watch start',
    defaults: () => ({
      look: 'image',
      every: draft('100'),
      images: [{ id: 'found', tolerance: draft('10') }],
      texts: [{ id: 'found' }],
      pixels: [{ id: 'found', color: draft(), tolerance: draft('10') }],
      where: 'point',
      at: draft(),
      matchCase: false,
      waitTimeoutMS: -1
    }),
    inputs: IN,
    outputs: foundOutputs,
    ...inParts(soughtParts),
    fields: [
      { path: 'look', label: 'Look for', input: 'choice', options: choices({ image: 'Image', text: 'Text', pixel: 'Pixel' }) },
      setupField,
      matchCaseField,
      { ...regionField, when: looksFor('image', 'text') },
      ...pixelPlaceFields,
      { path: 'every', label: 'Look every (ms)', input: 'numberFormula', min: LEAST_MS, step: 10 },
      timeoutField,
      saveTextField,
      savePositionField
    ],
    itemFields: soughtFields
  },

  click: {
    label: 'Click',
    icon: 'i-lucide-mouse-pointer-click',
    category: 'mouse',
    keywords: 'press button double',
    defaults: () => ({ button: 'left', count: draft('1'), modifiers: [], mode: 'click' }),
    inputs: IN,
    outputs: out,
    // `2 Left at position(40, 80)`
    ...inParts((node) => {
      const count = valueText(node.count)
      return [
        ...words(
          node.mode === 'click' && count !== '1' ? count : '',
          pressed(node.modifiers, node.button),
          node.mode === 'click' ? '' : node.mode
        ),
        ...placed('at', 'at', node.at)
      ]
    }),
    fields: [
      buttonField,
      { path: 'mode', label: 'Mode', input: 'choice', options: choices({ click: 'Click', down: 'Hold down', up: 'Let go' }) },
      { path: 'count', label: 'Count', input: 'numberFormula', min: 1, when: node => node.kind === 'click' && node.mode === 'click' },
      { path: 'at', label: 'At', input: 'position', optional: true },
      modifiersField,
      holdField,
      gapField
    ]
  },
  drag: {
    label: 'Drag',
    icon: 'i-lucide-grab',
    category: 'mouse',
    keywords: 'drop hold move',
    defaults: () => ({ button: 'left', to: draft(), modifiers: [], motion: 'jump' }),
    inputs: IN,
    outputs: out,
    ...inParts(node => followsPath(node) ? words('along a recorded path') : [...placed('from', 'from', node.from), ...placed('to', 'to', node.to)]),
    fields: [
      buttonField,
      { path: 'from', label: 'From', input: 'position', optional: true, when: node => !followsPath(node) },
      { path: 'to', label: 'To', input: 'position', when: node => !followsPath(node) },
      modifiersField,
      ...motionFields
    ]
  },
  moveMouse: {
    label: 'Move mouse',
    icon: 'i-lucide-mouse-pointer-2',
    category: 'mouse',
    keywords: 'cursor position',
    defaults: () => ({ to: draft(), motion: 'jump' }),
    inputs: IN,
    outputs: out,
    ...inParts(node => followsPath(node) ? words('along a recorded path') : placed('to', 'to', node.to)),
    fields: [{ path: 'to', label: 'To', input: 'position', when: node => !followsPath(node) }, ...motionFields]
  },
  scroll: {
    label: 'Scroll',
    icon: 'i-lucide-arrow-up-down',
    category: 'mouse',
    keywords: 'wheel',
    defaults: () => ({ direction: 'down', amount: draft('1'), modifiers: [] }),
    inputs: IN,
    outputs: out,
    ...inParts(node => [...words(node.direction, valueText(node.amount)), ...placed('at', 'at', node.at)]),
    fields: [
      { path: 'direction', label: 'Direction', input: 'choice', options: choices({ up: 'Up', down: 'Down', left: 'Left', right: 'Right' }, { up: 'i-lucide-arrow-up', down: 'i-lucide-arrow-down', left: 'i-lucide-arrow-left', right: 'i-lucide-arrow-right' }) },
      { path: 'amount', label: 'Amount', input: 'numberFormula', min: 1 },
      { path: 'at', label: 'At', input: 'position', optional: true },
      modifiersField
    ]
  },

  pressKeys: {
    label: 'Press keys',
    icon: 'i-lucide-command',
    category: 'keyboard',
    keywords: 'hotkey shortcut hold send',
    defaults: () => ({ keys: '', mode: 'press' }),
    inputs: IN,
    outputs: out,
    summary: node => joined(node.keys, node.mode === 'press' ? '' : node.mode),
    fields: [
      { path: 'keys', label: 'Keys', input: 'keys' },
      { path: 'mode', label: 'Mode', input: 'choice', options: choices({ press: 'Press', down: 'Hold down', up: 'Let go' }) },
      { ...holdField, when: hasNoTimings },
      { ...gapField, when: hasNoTimings },
      { path: 'timings', label: 'Recorded times', input: 'timings', when: node => !hasNoTimings(node) }
    ]
  },
  typeText: {
    label: 'Type text',
    icon: 'i-lucide-type',
    category: 'keyboard',
    keywords: 'write paste',
    defaults: () => ({ text: draft(), method: 'type' }),
    inputs: IN,
    outputs: out,
    summary: node => valueText(node.text),
    fields: [
      { path: 'text', label: 'Text', input: 'formula', wants: 'text' },
      { path: 'method', label: 'Method', input: 'choice', options: choices({ type: 'Type', paste: 'Paste' }) },
      gapField
    ]
  },

  detectImage: {
    label: 'Find image',
    icon: 'i-lucide-image',
    category: 'detection',
    keywords: 'detect screen search',
    // Long enough for what an earlier step changes on the screen.
    defaults: () => ({ images: [{ id: 'found', tolerance: draft('10') }], waitTimeoutMS: 100 }),
    inputs: IN,
    outputs: foundOutputs,
    summary: node => prefixed('in', node.region),
    fields: [setupField, regionField, timeoutField, savePositionField],
    itemFields: soughtFields
  },
  detectPixel: {
    label: 'Find pixel',
    icon: 'i-lucide-pipette',
    category: 'detection',
    keywords: 'detect color screen',
    defaults: () => ({ pixels: [{ id: 'found', color: draft(), tolerance: draft('10') }], where: 'point', at: draft(), waitTimeoutMS: 0 }),
    inputs: IN,
    outputs: foundOutputs,
    ...inParts(soughtParts),
    fields: [setupField, ...pixelPlaceFields, timeoutField, savePositionField],
    itemFields: soughtFields
  },
  detectText: {
    label: 'Find text',
    icon: 'i-lucide-scan-text',
    category: 'detection',
    keywords: 'detect ocr read screen',
    defaults: () => ({ texts: [{ id: 'found' }], matchCase: false, waitTimeoutMS: 0 }),
    inputs: IN,
    outputs: foundOutputs,
    summary: node => joined(node.texts.length === 1 ? valueText(node.texts[0]!.text) : '', prefixed('in', node.region)),
    fields: [setupField, matchCaseField, regionField, timeoutField, saveTextField, savePositionField],
    itemFields: soughtFields
  },

  wait: {
    label: 'Wait',
    icon: 'i-lucide-timer',
    category: 'flow',
    keywords: 'delay sleep pause',
    defaults: () => ({ ms: draft('500') }),
    inputs: IN,
    outputs: out,
    summary: (node) => {
      const ms = valueText(node.ms)
      return ms && `${ms} ms`
    },
    fields: [{ path: 'ms', label: 'Time (ms)', input: 'numberFormula', min: 0, step: 50 }]
  },
  if: {
    label: 'If',
    icon: 'i-lucide-split',
    category: 'flow',
    keywords: 'condition else branch',
    defaults: () => ({ branches: [{ id: crypto.randomUUID(), condition: emptyCondition() }] }),
    inputs: IN,
    outputs: node => [
      ...node.branches.map((branch, index) => ({
        id: branch.id,
        label: branch.label || conditionLabel(branch.condition) || `Condition ${index + 1}`
      })),
      { id: 'else', label: 'Else' }
    ],
    summary: () => '',
    fields: [{ path: 'branches', label: 'Branches', input: 'branches' }]
  },
  switch: {
    label: 'Switch',
    icon: 'i-lucide-list-tree',
    category: 'flow',
    keywords: 'case branch condition',
    defaults: () => ({
      value: draft(),
      cases: [{ id: crypto.randomUUID(), comparand: draft(), matchCase: false }]
    }),
    inputs: IN,
    outputs: node => [
      ...node.cases.map((item, index) => ({ id: item.id, label: item.label || valueText(item.comparand) || `Case ${index + 1}` })),
      { id: 'else', label: 'Default' }
    ],
    summary: node => valueText(node.value),
    fields: [
      { path: 'value', label: 'Value', input: 'formula' },
      { path: 'cases', label: 'Cases', input: 'branches' }
    ]
  },
  loop: {
    label: 'Loop',
    icon: 'i-lucide-repeat',
    category: 'flow',
    keywords: 'repeat while forever times',
    defaults: () => ({ repeat: { kind: 'count', count: draft('5'), condition: emptyCondition() } }),
    inputs: IN,
    outputs: () => [{ id: 'body', label: 'Body' }, { id: 'done', label: 'Done' }],
    summary: ({ repeat }) => {
      if (repeat.kind === 'forever') return 'forever'
      if (repeat.kind === 'while') return joined('while', conditionSummary(repeat.condition).trim())
      const count = valueText(repeat.count)
      return count && `${count} times`
    },
    fields: [
      { path: 'repeat.kind', label: 'Repeat', input: 'choice', options: choices({ count: 'Times', forever: 'Forever', while: 'While' }) },
      { path: 'repeat.count', label: 'Times', input: 'numberFormula', min: 1, when: node => node.kind === 'loop' && node.repeat.kind === 'count' },
      { path: 'repeat.condition', label: 'While', input: 'condition', when: node => node.kind === 'loop' && node.repeat.kind === 'while' }
    ]
  },
  goTo: {
    label: 'Go to',
    icon: 'i-lucide-corner-down-right',
    category: 'flow',
    keywords: 'jump continue',
    defaults: () => ({}),
    inputs: IN,
    outputs: () => [],
    summary: (node, { nodeTitle }) => (node.target && nodeTitle(node.target.nodeId)) ?? '',
    fields: [{ path: 'target', label: 'Target', input: 'node', optional: true }]
  },
  end: {
    label: 'End',
    icon: 'i-lucide-circle-stop',
    category: 'flow',
    keywords: 'stop finish',
    defaults: () => ({}),
    inputs: IN,
    outputs: () => [],
    summary: () => '',
    fields: []
  },

  setVariable: {
    label: 'Set variable',
    icon: 'i-lucide-variable',
    category: 'data',
    keywords: 'var store save assign',
    defaults: () => ({ value: draft() }),
    inputs: IN,
    outputs: out,
    summary: (node, { variableName }) => {
      const name = node.variableId && variableName(node.variableId)
      return name ? joined(`$${name} =`, valueText(node.value)) : valueText(node.value)
    },
    fields: [
      { path: 'variableId', label: 'Variable', input: 'variable', optional: true },
      { path: 'value', label: 'Value', input: 'formula' }
    ]
  },
  log: {
    label: 'Log',
    icon: 'i-lucide-scroll-text',
    category: 'data',
    keywords: 'print message debug',
    defaults: () => ({ level: 'info', message: draft() }),
    inputs: IN,
    outputs: out,
    summary: node => valueText(node.message),
    fields: [
      { path: 'level', label: 'Level', input: 'choice', options: choices({ info: 'Info', warning: 'Warning', error: 'Error' }, { info: 'i-lucide-info', warning: 'i-lucide-triangle-alert', error: 'i-lucide-circle-x' }) },
      { path: 'message', label: 'Message', input: 'formula' }
    ]
  },

  focusWindow: {
    label: 'Focus window',
    icon: 'i-lucide-app-window',
    category: 'windows',
    keywords: 'activate switch app',
    defaults: () => ({
      find: [{ title: { compare: 'contains', text: '', matchCase: false } }],
      waitTimeoutMS: 0
    }),
    inputs: IN,
    outputs: outOrFailed,
    summary: node => windowText(node.find[0]),
    fields: [{ path: 'find', label: 'Window to find', input: 'windows' }, timeoutField]
  },
  focusScreen: {
    label: 'Focus screen',
    icon: 'i-lucide-monitor',
    category: 'windows',
    keywords: 'monitor display',
    defaults: () => ({}),
    inputs: IN,
    outputs: outOrFailed,
    summary: node => node.screen ? screenText(node.screen) : '',
    fields: [{ path: 'screen', label: 'Screen', input: 'screen' }]
  },

  openProgram: {
    label: 'Open program',
    icon: 'i-lucide-rocket',
    category: 'system',
    keywords: 'run launch start app exe',
    defaults: () => ({ path: draft(), args: [], waitForExit: false }),
    inputs: IN,
    outputs: outOrFailed,
    summary: node => valueText(node.path),
    fields: [
      { path: 'path', label: 'Program', input: 'program' },
      { path: 'args', label: 'Arguments', input: 'formulas', wants: 'text', help: 'Each one is passed separately, so spaces need no extra quotes.' },
      { path: 'workingDir', label: 'Start in', input: 'formula', wants: 'text', optional: true },
      { path: 'waitForExit', label: 'Wait until it closes', input: 'switch' }
    ]
  },
  openUrl: {
    label: 'Open URL',
    icon: 'i-lucide-globe',
    category: 'system',
    keywords: 'website link browser web',
    defaults: () => ({ url: draft() }),
    inputs: IN,
    outputs: outOrFailed,
    summary: node => valueText(node.url),
    fields: [
      { path: 'url', label: 'URL', input: 'formula', wants: 'text', literal: urlProblem }
    ]
  },
  killProcess: {
    label: 'Close program',
    icon: 'i-lucide-circle-x',
    category: 'system',
    keywords: 'kill process end quit exit stop app',
    defaults: () => ({ match: { compare: 'equals', text: '' }, all: false }),
    inputs: IN,
    outputs: outOrFailed,
    summary: node => node.match.text,
    fields: [
      { path: 'match.compare', label: 'Program name', input: 'choice', options: choices({ equals: 'Equals', contains: 'Contains' }) },
      { path: 'match.text', label: 'Name', input: 'programName', required: 'Type a name, such as game.exe' },
      { path: 'all', label: 'Close every match', input: 'switch', help: 'When off, only the first one' }
    ]
  },
  runCommand: {
    label: 'Run command',
    icon: 'i-lucide-terminal',
    category: 'system',
    keywords: 'shell powershell cmd',
    defaults: () => ({ shell: 'powershell', command: draft(), hidden: true, waitTimeoutMS: -1 }),
    inputs: IN,
    outputs: outOrFailed,
    summary: node => valueText(node.command),
    fields: [
      { path: 'shell', label: 'Shell', input: 'choice', options: choices({ powershell: 'PowerShell', cmd: 'cmd' }) },
      { path: 'command', label: 'Command', input: 'formula', wants: 'text' },
      { path: 'hidden', label: 'Hide its window', input: 'switch' },
      { path: 'saveOutputTo', label: 'Save output to', input: 'variable', creates: 'text', optional: true },
      timeoutField
    ]
  },

  copyPath: {
    label: 'Copy file or folder',
    icon: 'i-lucide-copy',
    category: 'files',
    keywords: 'duplicate path',
    defaults: () => ({ from: draft(), to: draft(), overwrite: false }),
    inputs: IN,
    outputs: outOrFailed,
    summary: node => transferText(node.from, node.to),
    fields: [
      { path: 'from', label: 'From', input: 'path', browse: ['file', 'folder'] },
      { path: 'to', label: 'To', input: 'path', browse: ['newFile', 'folder'] },
      { path: 'overwrite', label: 'Overwrite', input: 'switch', help: 'When off, it fails if there is something already' }
    ]
  },
  movePath: {
    label: 'Move file or folder',
    icon: 'i-lucide-folder-input',
    category: 'files',
    keywords: 'rename path',
    defaults: () => ({ from: draft(), to: draft(), overwrite: false }),
    inputs: IN,
    outputs: outOrFailed,
    summary: node => transferText(node.from, node.to),
    fields: [
      { path: 'from', label: 'From', input: 'path', browse: ['file', 'folder'] },
      { path: 'to', label: 'To', input: 'path', browse: ['newFile', 'folder'] },
      { path: 'overwrite', label: 'Overwrite', input: 'switch', help: 'When off, it fails if there is something already' }
    ]
  },
  deletePath: {
    label: 'Delete file or folder',
    icon: 'i-lucide-trash-2',
    category: 'files',
    keywords: 'remove path recycle bin',
    defaults: () => ({ path: draft(), permanent: false }),
    inputs: IN,
    outputs: outOrFailed,
    summary: node => valueText(node.path),
    fields: [
      { path: 'path', label: 'Path', input: 'path', browse: ['file', 'folder'], required: 'Pick what to delete', literal: deleteProblem },
      { path: 'permanent', label: 'Delete permanently', input: 'switch', help: 'When off, it goes to the Recycle Bin' }
    ]
  },
  createFolder: {
    label: 'Create folder',
    icon: 'i-lucide-folder-plus',
    category: 'files',
    keywords: 'new directory path',
    defaults: () => ({ path: draft() }),
    inputs: IN,
    outputs: outOrFailed,
    summary: node => valueText(node.path),
    fields: [
      { path: 'path', label: 'Path', input: 'path', browse: ['folder'] }
    ]
  },
  readFile: {
    label: 'Read file',
    icon: 'i-lucide-file-text',
    category: 'files',
    keywords: 'load text open',
    defaults: () => ({ path: draft() }),
    inputs: IN,
    outputs: outOrFailed,
    summary: (node, { variableName }) => joined(valueText(node.path), prefixedName('to', node.saveTo && variableName(node.saveTo))),
    fields: [
      { path: 'path', label: 'Path', input: 'path', browse: ['file'] },
      { path: 'saveTo', label: 'Save text to', input: 'variable', creates: 'text', optional: true }
    ]
  },
  writeFile: {
    label: 'Write file',
    icon: 'i-lucide-file-pen',
    category: 'files',
    keywords: 'save text append',
    defaults: () => ({ path: draft(), text: draft(), mode: 'replace' }),
    inputs: IN,
    outputs: outOrFailed,
    summary: node => valueText(node.path),
    fields: [
      { path: 'path', label: 'Path', input: 'path', browse: ['file', 'newFile'] },
      { path: 'text', label: 'Text', input: 'formula', wants: 'text' },
      { path: 'mode', label: 'What is in it already', input: 'choice', options: choices({ replace: 'Replace', append: 'Add to the end' }) }
    ]
  },

  script: {
    label: 'Script',
    icon: 'i-lucide-code',
    category: 'script',
    keywords: 'ahk autohotkey code custom',
    defaults: () => ({ backend: 'ahk', code: '' }),
    inputs: IN,
    outputs: out,
    summary: node => node.code.trim().split('\n')[0] ?? '',
    fields: [{ path: 'code', label: 'AutoHotkey v2 code', input: 'text', multiline: true, code: true }]
  },

  group: {
    label: 'Group',
    icon: 'i-lucide-group',
    category: 'groups',
    hidden: true,
    defaults: () => ({}),
    inputs: () => [],
    outputs: () => [],
    summary: () => '',
    fields: [colorField]
  },

  function: {
    label: 'Function',
    icon: 'i-lucide-square-function',
    category: 'groups',
    keywords: 'new procedure reuse box',
    defaults: () => ({ points: [{ id: crypto.randomUUID(), label: 'in', direction: 'in', offset: 50 }] }),
    // Every point has both an input and an output, one on each side of the border.
    inputs: node => node.points.map(({ id, label }) => ({ id, label })),
    outputs: node => node.points.map(({ id, label }) => ({ id, label })),
    summary: () => '',
    fields: [{ path: 'points', label: 'Points', input: 'points' }, { path: 'parameters', label: 'Parameters', input: 'parameters' }, colorField]
  },

  functionCall: {
    label: 'Call a function',
    icon: 'i-lucide-corner-down-right',
    category: 'groups',
    keywords: 'run use procedure',
    defaults: () => ({ functionId: '' }),
    inputs: (node, { functionOf }) => pointsOf(functionOf(node.functionId), 'in'),
    outputs: (node, { functionOf }) => pointsOf(functionOf(node.functionId), 'out'),
    summary: () => '',
    fields: [{ path: 'functionId', label: 'Function', input: 'function' }]
  },

  comment: {
    label: 'Comment',
    icon: 'i-lucide-sticky-note',
    category: 'notes',
    keywords: 'note text',
    defaults: () => ({ text: '', size: { width: 200, height: 100 } }),
    inputs: () => [],
    outputs: () => [],
    summary: node => node.text,
    fields: [{ path: 'text', label: 'Text', input: 'text', multiline: true }]
  }
}

export const NODE_KINDS = Object.keys(NODES) as NodeKind[]

// The entry for a node or kind, typed for any node.
export function definitionOf(kind: NodeKind): NodeDefinition {
  return NODES[kind] as unknown as NodeDefinition
}

// Also those of the items in a list. With several of them, the label says whose it is.
export function allFields(node: Pick<CanvasNode, 'kind'>): NodeField[] {
  const { fields, itemFields } = definitionOf(node.kind)
  const items = itemFields?.(node as CanvasNode) ?? []
  return [...fields, ...items.flatMap(({ name, fields }) => items.length > 1 ? fields.map(field => ({ ...field, label: `${name}: ${field.label}` })) : fields)]
}

// On the canvas and in the log. A call has the color of its function.
export function nodeColor(node: CanvasNode, context: SummaryContext = NO_CONTEXT): string {
  if (node.kind === 'functionCall') return `var(--group-${context.functionOf(node.functionId)?.color ?? 'gray'})`
  if (node.kind === 'function' || node.kind === 'group') return `var(--group-${node.color ?? 'gray'})`
  return `var(--node-${definitionOf(node.kind).category})`
}

// A call is named after its function, which only `context` knows.
export function nodeTitle(node: CanvasNode, context = NO_CONTEXT): string {
  const called = node.kind === 'functionCall' ? context.functionOf(node.functionId) : undefined
  return node.label || (called && nodeTitle(called)) || definitionOf(node.kind).label
}

// The line under the title.
export const nodeSummary = (node: CanvasNode, context = NO_CONTEXT): string => definitionOf(node.kind).summary(node, context)

// Of a call, for each parameter of its function.
export function parameterFields(parameters: readonly Variable[]): NodeField[] {
  return parameters.map(({ id, name, type, initial, values }) => ({
    path: `values.${id}`,
    label: name,
    input: type === 'number' ? 'numberFormula' : type === 'position' || type === 'region' || type === 'color' ? type : 'formula',
    wants: type,
    ...(values && { wantsValues: values }),
    optional: true,
    placeholder: literalText(initial, type)
  }))
}

// Without `context`, a call has no points.
export function nodeInputs(node: CanvasNode, context = NO_CONTEXT): NodeOutput[] {
  return definitionOf(node.kind).inputs(node, context)
}

export function nodeOutputs(node: CanvasNode, context = NO_CONTEXT): NodeOutput[] {
  return definitionOf(node.kind).outputs(node, context)
}

export function createNode(kind: NodeKind, position: { x: number, y: number }): CanvasNode {
  return {
    ...definitionOf(kind).defaults(),
    id: crypto.randomUUID(),
    kind,
    enabled: true,
    position
  } as CanvasNode
}
