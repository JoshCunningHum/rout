import { z } from 'zod'
import { GRAPH_VERSION } from '~/constants/nodes'
import type { Screenshot } from '~/lib/nodes/detection'
import type { MousePath } from '~/lib/recording/paths'
import { isStray } from './store'
import type {
  CanvasNode, Condition, LiteralValue, NodeKind, NodeOf, Origin, SpaceGraph, Value, Variable
} from '~/types/space'

// What a file of a space can hold. Files come from other people, so everything in them is checked, and what
// isn't known is left out. See docs/design/storage.md, Space files.

// Every field of the type has to be here, also the ones that can be missing.
type Fields<Item> = { [Key in keyof Required<Item>]: z.ZodType<Item[Key]> }

const id = z.string().min(1).max(200)
// What points at something can be empty, until one is picked.
const reference = z.string().max(200)
const uuid = z.uuid()
const text = z.string()
const number = z.number()
const point = z.object({ x: number, y: number })
const size = z.object({ width: number, height: number })
const box = z.object({ left: number, top: number, right: number, bottom: number })

// Values and conditions

const valueType = z.enum(['text', 'number', 'boolean', 'position', 'region', 'color', 'list', 'dictionary'])
const origin: z.ZodType<Origin> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('screen'), screenId: text }),
  z.object({ kind: z.literal('window') }),
  z.object({ kind: z.literal('desktop') })
])
const position = point.extend({ origin })
const region = box.extend({ origin })
const literal: z.ZodType<LiteralValue> = z.lazy(() => z.union([text, number, z.boolean(), position, region, z.array(literal)]))

// A dictionary, as it was typed.
const lines = z.object({ kind: z.literal('draft'), text })

const LITERALS: Record<z.infer<typeof valueType>, z.ZodType> = {
  text, number, position, region, boolean: z.boolean(), color: text, list: z.array(literal), dictionary: lines
}

const value: z.ZodType<Value> = z.lazy(() => z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('literal'), type: valueType, value: literal }),
  z.object({ kind: z.literal('variable'), variableId: reference }),
  z.object({ kind: z.literal('operation'), operator: text, operands: z.array(value) }),
  z.object({ kind: z.literal('call'), function: text, args: z.array(value) }),
  z.object({ kind: z.literal('condition'), condition }),
  z.object({ kind: z.literal('draft'), text })
]))

const textMatch = z.object({ compare: z.enum(['equals', 'contains', 'startsWith', 'regex']), text, matchCase: z.boolean() })
const windowMatch = z.object({ title: textMatch.optional(), exe: textMatch.optional(), class: textMatch.optional() })

const condition: z.ZodType<Condition> = z.lazy(() => z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('formula'), value }),
  z.object({
    kind: z.literal('compare'),
    left: value,
    operator: z.enum(['==', '!=', '<', '<=', '>', '>=', 'contains', 'notContains', 'startsWith', 'endsWith']),
    right: value,
    matchCase: z.boolean()
  }),
  z.object({ kind: z.literal('activeWindow'), windows: z.array(windowMatch) }),
  z.object({ kind: z.literal('group'), match: z.enum(['all', 'any', 'none']), conditions: z.array(condition) })
]))

const variable: z.ZodType<Variable> = z.object({ id, name: text, type: valueType, initial: z.union([literal, lines]), values: z.array(valueType).optional() })
  .refine(({ type, initial }) => LITERALS[type].safeParse(initial).success, 'A variable starts with a value of another type')

const hasOwnIds = (items: { id: string }[]) => new Set(items.map(item => item.id)).size === items.length

// Nodes

const base = {
  id,
  label: text.optional(),
  enabled: z.boolean(),
  position: point,
  parentId: id.optional()
}
const trigger = { ...base, waitTimeoutMS: number }
const modifiers = z.array(z.enum(['ctrl', 'alt', 'shift', 'win']))
const button = z.enum(['left', 'right', 'middle', '4', '5'])
const moving = { motion: z.enum(['jump', 'glide', 'path']), pathId: reference.optional(), pathFromCursor: z.boolean().optional() }
const sought = { id, label: text.optional() }
const setup = { screenshotId: reference.optional(), target: box.optional() }
const placed = { pictures: z.object({ at: reference.optional(), from: reference.optional(), to: reference.optional() }).optional() }
const images = z.array(z.object({ ...sought, ...setup, tolerance: value })).min(1).refine(hasOwnIds, 'Two images have the same id')
const texts = z.array(z.object({ ...sought, text: value.optional() })).min(1).refine(hasOwnIds, 'Two texts have the same id')
const pixels = z.array(z.object({ ...sought, color: value, tolerance: value })).min(1).refine(hasOwnIds, 'Two pixels have the same id')
const where = z.enum(['point', 'area'])
const transfer = { ...base, from: value, to: value, overwrite: z.boolean() }
const color = z.enum(['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']).optional()

const NODE_FIELDS: { [Kind in NodeKind]: Omit<Fields<NodeOf<Kind>>, 'kind'> } = {
  triggerKey: { ...trigger, keys: text },
  triggerMouse: { ...trigger, button, modifiers, where: z.enum(['anywhere', 'inside', 'outside']).optional(), range: value.optional() },
  triggerTime: {
    ...trigger,
    schedule: z.object({
      kind: z.enum(['every', 'daily', 'once']),
      every: z.object({ amount: value, unit: z.enum(['milliseconds', 'seconds', 'minutes', 'hours']) }),
      daily: z.object({ time: text, weekdays: z.array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])) }),
      once: text
    })
  },
  triggerScreen: {
    ...trigger,
    ...setup,
    ...placed,
    look: z.enum(['image', 'text', 'pixel']),
    every: value,
    images,
    texts,
    pixels,
    region: value.optional(),
    where,
    at: value,
    matchCase: z.boolean(),
    savePositionTo: reference.optional(),
    saveTextTo: reference.optional()
  },
  click: {
    ...base, ...placed, button, count: value, at: value.optional(), modifiers, mode: z.enum(['click', 'down', 'up']), holdMs: value.optional(), gapMs: value.optional()
  },
  drag: { ...base, ...placed, ...moving, button, from: value.optional(), to: value, modifiers },
  moveMouse: { ...base, ...placed, ...moving, to: value },
  scroll: { ...base, ...placed, direction: z.enum(['up', 'down', 'left', 'right']), amount: value, at: value.optional(), modifiers },
  pressKeys: {
    ...base,
    keys: text,
    mode: z.enum(['press', 'down', 'up']),
    holdMs: value.optional(),
    gapMs: value.optional(),
    timings: z.array(z.object({ holdMs: number.optional(), gapMs: number.optional() })).optional()
  },
  typeText: { ...base, text: value, gapMs: value.optional(), method: z.enum(['type', 'paste']) },
  detectImage: {
    ...base,
    images,
    waitTimeoutMS: number,
    savePositionTo: reference.optional(),
    region: value.optional()
  },
  detectPixel: {
    ...base, ...placed, ...setup, waitTimeoutMS: number, savePositionTo: reference.optional(), pixels, where, at: value, region: value.optional()
  },
  detectText: {
    ...base,
    ...setup,
    waitTimeoutMS: number,
    savePositionTo: reference.optional(),
    texts,
    region: value.optional(),
    matchCase: z.boolean(),
    saveTextTo: reference.optional()
  },
  wait: { ...base, ms: value },
  if: { ...base, branches: z.array(z.object({ id, label: text.optional(), condition })) },
  switch: { ...base, value, cases: z.array(z.object({ id, label: text.optional(), comparand: value, matchCase: z.boolean() })) },
  loop: { ...base, repeat: z.object({ kind: z.enum(['count', 'forever', 'while']), count: value, condition }) },
  goTo: { ...base, target: z.object({ nodeId: reference, handleId: reference }).optional() },
  end: base,
  setVariable: { ...base, variableId: reference.optional(), value },
  log: { ...base, level: z.enum(['info', 'warning', 'error']), message: value },
  focusWindow: { ...base, find: z.array(windowMatch), waitTimeoutMS: number },
  focusScreen: { ...base, screen: text.optional() },
  openProgram: { ...base, path: value, args: z.array(value), workingDir: value.optional(), waitForExit: z.boolean() },
  openUrl: { ...base, url: value },
  killProcess: { ...base, match: z.object({ compare: z.enum(['equals', 'contains']), text }), all: z.boolean() },
  runCommand: {
    ...base, shell: z.enum(['cmd', 'powershell']), command: value, hidden: z.boolean(), saveOutputTo: reference.optional(), waitTimeoutMS: number
  },
  copyPath: transfer,
  movePath: transfer,
  deletePath: { ...base, path: value, permanent: z.boolean() },
  createFolder: { ...base, path: value },
  readFile: { ...base, path: value, saveTo: reference.optional() },
  writeFile: { ...base, path: value, text: value, mode: z.enum(['replace', 'append']) },
  script: { ...base, backend: z.literal('ahk'), code: text },
  comment: { ...base, text, size },
  group: { ...base, color, size: size.optional() },
  function: {
    ...base,
    color,
    size: size.optional(),
    points: z.array(z.object({ id, label: text, direction: z.enum(['in', 'out']), offset: number })),
    // Fields of a call find them by this id.
    parameters: z.array(variable.refine(parameter => uuid.safeParse(parameter.id).success, 'A parameter has a broken id')).optional()
  },
  functionCall: { ...base, functionId: reference, values: z.record(uuid, value).optional() }
}

const nodeSchemas = new Map(Object.entries(NODE_FIELDS).map(([kind, fields]) => [kind, z.object({ kind: z.literal(kind), ...fields })]))

// By its kind, so a mistake names the field and not every kind there is.
const node = z.looseObject({ kind: text }).transform((input, context): CanvasNode => {
  const result = nodeSchemas.get(input.kind)?.safeParse(input)
  if (result?.success) return result.data as unknown as CanvasNode
  const issue = result?.error.issues[0]
  context.addIssue({ code: 'custom', message: issue ? `${issue.path.join('.')}: ${issue.message}` : `There is no node ${input.kind}` })
  return z.NEVER
})

const edge = z.object({ id, source: id, sourceHandle: id, target: id, targetHandle: id, stacked: z.boolean().optional() })

// Without what points at something that isn't there. A box in itself would never end, so that isn't kept either.
function withoutLoose(graph: SpaceGraph): SpaceGraph {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]))
  const isBox = (id: string) => ['group', 'function'].includes(nodes.get(id)?.kind ?? '')
  const isPlaced = (node: CanvasNode) => {
    const seen = new Set([node.id])
    for (let around = node.parentId; around; around = nodes.get(around)!.parentId) {
      if (seen.has(around) || !isBox(around)) return false
      seen.add(around)
    }
    return true
  }
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (isPlaced(node)) return node
      const { parentId, ...rest } = node
      return rest as CanvasNode
    }),
    edges: graph.edges.filter(edge => nodes.has(edge.source) && nodes.has(edge.target))
  }
}

const way = z.literal('duplication').optional()

const graph = z.object({
  version: z.literal(GRAPH_VERSION),
  variables: z.array(variable).refine(hasOwnIds, 'Two variables have the same id'),
  nodes: z.array(node).refine(hasOwnIds, 'Two nodes have the same id'),
  edges: z.preprocess(
    edges => Array.isArray(edges) ? edges.filter(edge => !isStray(edge)) : edges,
    z.array(edge).refine(hasOwnIds, 'Two wires have the same id')
  ),
  onlyIn: z.array(windowMatch).optional(),
  overrides: z.object({
    unexpectedWindow: z.object({ mode: z.enum(['allow', 'deny']), titles: z.array(textMatch) }).optional(),
    clickRegion: value.optional(),
    leaveOutLog: z.literal(true).optional(),
    clearLog: z.literal(true).optional(),
    overlay: z.enum(['topLeft', 'top', 'topRight', 'bottomLeft', 'bottom', 'bottomRight']).optional(),
    capture: z.object({ image: way, text: way, pixel: way }).optional()
  }).optional()
} satisfies Fields<SpaceGraph>)
  .refine(graph => hasOwnIds([...graph.variables, ...graph.nodes.flatMap(node => node.kind === 'function' ? node.parameters ?? [] : [])]), 'Two variables have the same id')
  .transform(withoutLoose)

// Next to the graph

const area = z.object({ left: z.int(), top: z.int(), width: z.int().min(1), height: z.int().min(1) })

const corner = z.object({ x: number, y: number, from: text }).optional()
const picture = z.object({ id, png: z.base64(), source: text, name: text, ...area.shape, corner })

const path = z.object({
  id,
  origin,
  rate: number.min(1).max(10_000),
  points: text.regex(/^-?\d+,-?\d+(,-?\d+,-?\d+)*$/),
  place: z.object({ corner: point, screens: z.array(area.extend({ name: text })) }).optional()
} satisfies Fields<MousePath>)

export const FILE_FORMAT = 'rout/space'
export const FILE_VERSION = 1

// Read first, since a newer file can look different.
export const headSchema = z.object({
  format: z.literal(FILE_FORMAT),
  formatVersion: z.int(),
  space: z.object({ graph: z.object({ version: z.int() }) })
})

// The app also adds the `log` of the space when it saves a file (src-tauri/src/space_file.rs). That is only to look at, so
// importing leaves it out like any unknown field.
export const fileSchema = z.object({
  format: z.literal(FILE_FORMAT),
  formatVersion: z.literal(FILE_VERSION),
  space: z.object({
    id: uuid,
    name: text.trim().min(1).max(200),
    versions: z.array(uuid).min(1).refine(ids => new Set(ids).size === ids.length, 'A version is there twice'),
    graph
  }),
  pictures: z.array(picture).refine(hasOwnIds, 'Two pictures have the same id'),
  paths: z.array(path).refine(hasOwnIds, 'Two paths have the same id')
})

export type SpaceFile = z.infer<typeof fileSchema>
export type FilePicture = SpaceFile['pictures'][number]

// The picture as the screenshot that a node is set up on. The windows on it stay out of files.
export const screenshotOf = ({ id, name, source, left, top, width, height, corner }: FilePicture): Screenshot =>
  ({ id, source, shot: { name, left, top, width, height, windows: [], ...(corner && { corner }) } })
