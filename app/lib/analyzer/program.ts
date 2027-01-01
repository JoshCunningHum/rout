import { functionAround, parametersAround, parametersOf } from '~/lib/editor/functions'
import { getPath, setPath } from '~/lib/editor/paths'
import type { TriggerNode } from '~/lib/editor/triggers'
import { workedOut } from '~/lib/formula/evaluate'
import { converted, newGroup } from '~/lib/nodes/conditions'
import { allFields, nodeOutputs, nodeTitle } from '~/lib/nodes/registry'
import { findOf, isFind, soughtIn, type DetectionNode, type FindNode } from '~/lib/nodes/sought'
import { fieldRule } from '~/lib/nodes/validation'
import { formulaText } from '~/lib/nodes/values'
import type { CanvasNode, Condition, FunctionNode, IfNode, SpaceGraph, SpaceOverrides, SwitchNode, Value, Variable, WindowMatch, WorkedVariable } from '~/types/space'
import type { Flow, Port, Reach } from './reach'
import { fill, literal, startingValue, toCondition, toValue } from './values'

// What the analyzer hands to a translator: only steps and links, with every formula as a tree. See
// docs/design/pipeline.md, Program.

// Nothing ends the flow. An exit leaves the function, to where it was called. A flow that started inside
// the function ends there.
export type Link = { step: string } | { exit: string } | undefined

// Worked out once, the first time something needs it. The conditions use it as a variable with this id.
export interface Shared {
  id: string
  value: Value
}

export type Action
  = | Exclude<CanvasNode, { kind: 'if' | 'switch' | 'goTo' | 'function' | 'functionCall' | 'group' | 'comment' }>
    | { kind: 'if', shared: Shared[], branches: { id: string, condition: Condition }[] }
    | { kind: 'call', functionId: string, entry: string, values?: ParameterValues }
    // Before the first step of a flow: saves what a watch saw.
    | { kind: 'seen', watchId: string, savePositionTo?: string, saveTextTo?: string }

// What a call gives each parameter of the function, by its id.
export type ParameterValues = Record<string, Value>

export interface Step {
  id: string
  // Where it came from, for logs and highlighting.
  nodeIds: string[]
  // A trigger here is in the middle of a flow, which waits for it.
  action: Action
  // By output.
  next: Record<string, Link>
  // The function it's in.
  functionId?: string
}

export interface Guard {
  nodeIds: string[]
  shared: Shared[]
  condition: Condition
}

// A node that is looked for in the background: one before a trigger, or a trigger itself. A condition of the kind `onScreen`
// has its id.
export interface Watch {
  nodeId: string
  node: FindNode
  // In ms.
  every: Value
}

export interface Entry {
  nodeIds: string[]
  trigger: TriggerNode
  // For a trigger with an entry for each output.
  output?: string
  // Has to hold for the trigger to do anything.
  guard?: Guard
  first: Link
  // For a trigger inside of a function: what its parameters start with.
  values?: ParameterValues
}

export interface ProgramFunction {
  id: string
  name: string
  // Where each input that is used leads to.
  entries: Record<string, Link>
}

export interface Program {
  variables: WorkedVariable[]
  // Those of every function that is used. Each call has its own values for them.
  parameters: WorkedVariable[]
  // Every trigger only works while one of these is active.
  onlyIn?: WindowMatch[]
  overrides?: SpaceOverrides
  entries: Entry[]
  watches: Watch[]
  steps: Step[]
  functions: ProgramFunction[]
}

// How often a node before a trigger looks.
const GUARD_PACE = 100

const FORMULAS = ['formula', 'numberFormula', 'position', 'region', 'color', 'program', 'path', 'formulas', 'condition']

// The node with its formulas as trees. The ones that aren't used, such as the count of a loop that runs
// forever, are left out.
function withTrees<Node extends CanvasNode>(node: Node, variables: Variable[]): Node {
  const fields = allFields(node).filter(({ input }) => FORMULAS.includes(input))
  const used = (field: typeof fields[number]) => field.when?.(node) ?? true
  let result = node
  for (const field of fields.toSorted((a, b) => Number(used(a)) - Number(used(b)))) {
    const value = getPath(node, field.path)
    if (value === undefined) continue
    let tree: unknown
    if (used(field)) {
      if (field.input === 'condition') {
        tree = toCondition(value as Condition, variables)
      } else if (field.input === 'formulas') {
        tree = (value as Value[]).map(formulaText).filter(text => text.trim()).map(text => toValue(text, variables, field.wants))
      } else {
        const text = formulaText(value as Value)
        const rule = fieldRule(node, field, variables)
        tree = text.trim() ? toValue(text, variables, rule?.type, rule?.values) : undefined
      }
    }
    result = setPath(result, field.path, tree)
  }
  return result
}

// The rows of an If or a Switch, which becomes an If. The value of a Switch is worked out once, or
// `random()` would give every case another number.
function checksOf(node: IfNode | SwitchNode, variables: Variable[]): Extract<Action, { kind: 'if' }> {
  if (node.kind === 'if') {
    return { kind: 'if', shared: [], branches: node.branches.map(({ id, condition }) => ({ id, condition: toCondition(condition, variables) })) }
  }
  const { branches } = converted(node) as IfNode
  const value = toValue(formulaText(node.value), variables)
  const isPlain = value.kind === 'literal' || value.kind === 'variable'
  const id = `value:${node.id}`
  const left: Value = isPlain ? value : { kind: 'variable', variableId: id }
  const rows = branches.map(({ id, condition }) => ({ id, condition: toCondition(condition, variables, left) }))
  return { kind: 'if', shared: isPlain || rows.every(({ condition }) => condition.kind === 'formula') ? [] : [{ id, value }], branches: rows }
}

const all = (conditions: Condition[]) => conditions.length === 1 ? conditions[0]! : newGroup('all', conditions)

// Every way through the guards before a trigger. One of them has to hold.
function guardOf(id: string, flow: Flow, leads: Reach['leads'], readable: (id: string) => Variable[]): (Guard & { seen: FindNode[] }) | undefined {
  const nodeIds = new Set<string>()
  // Those that are on a way by something that is there.
  const seen = new Set<FindNode>()
  const shared = new Map<string, Shared>()

  // Nothing when it always holds. `path` keeps guards in a circle from going around.
  function before(id: string, path: string[]): Condition | undefined {
    const wires = flow.into(id).filter(({ source }) => leads(source) && !path.includes(source))
    if (!wires.length) return
    const ways = wires.map(({ source, sourceHandle }) => {
      const node = flow.nodes.get(source) as IfNode | SwitchNode | FindNode
      nodeIds.add(source)
      if (isFind(node)) {
        if (sourceHandle !== 'notFound') seen.add(node)
        const label = `${nodeTitle(node)}: ${nodeOutputs(node).find(({ id }) => id === sourceHandle)?.label ?? 'Not found'}`
        const earlier = before(source, [...path, source])
        return all([...(earlier ? [earlier] : []), { kind: 'onScreen', nodeId: source, output: sourceHandle, label }])
      }
      const checks = checksOf(node, readable(source))
      checks.shared.forEach(one => shared.set(one.id, one))
      // A lower row is only looked at when the ones above it don't hold.
      const at = checks.branches.findIndex(branch => branch.id === sourceHandle)
      const above = (at < 0 ? checks.branches : checks.branches.slice(0, at)).map(branch => branch.condition)
      const earlier = before(source, [...path, source])
      return all([
        ...(earlier ? [earlier] : []),
        ...(above.length ? [newGroup('none', above)] : []),
        ...(at < 0 ? [] : [checks.branches[at]!.condition])
      ])
    })
    return ways.length === 1 ? ways[0] : newGroup('any', ways)
  }

  const condition = before(id, [id])
  return condition && { nodeIds: [...nodeIds], shared: [...shared.values()], condition, seen: [...seen] }
}

// Only for a graph without mistakes in what is reached.
export function programOf(graph: SpaceGraph, flow: Flow, reach: Reach): Program {
  const { variables } = graph
  const startingParameters = (node: CanvasNode | undefined) => workedOut(parametersOf(node), [...variables, ...parametersOf(node)])
  const readable = (id: string) => [...variables, ...parametersAround(id, flow.nodes)]

  // A call is one step for each input it's entered by.
  const isCall = (node: CanvasNode) => node.kind === 'functionCall' || node.kind === 'function'
  const stepId = ({ id, handle }: Port) => isCall(flow.nodes.get(id)!) ? `${id}:${handle}` : id
  const exitAt = ({ id, handle }: Port) => {
    const node = flow.nodes.get(id)
    return node?.kind === 'function' && node.points.some(point => point.id === handle && point.direction === 'out')
  }
  const reached = new Map(reach.ports
    .filter(port => flow.nodes.get(port.id)!.kind !== 'goTo' && !exitAt(port))
    .map(port => [stepId(port), port]))

  function linkTo(port: Port | undefined): Link {
    const seen = new Set<string>()
    while (port && !seen.has(port.id)) {
      const node = flow.nodes.get(port.id)
      if (!node || !flow.on(node.id)) return
      if (node.kind !== 'goTo') {
        if (exitAt(port)) return { exit: port.handle }
        const step = stepId(port)
        return reached.has(step) ? { step } : undefined
      }
      seen.add(node.id)
      port = node.target && { id: node.target.nodeId, handle: node.target.handleId }
    }
  }

  const entered = new Map<string, Record<string, Link>>()
  const steps = [...reached].map(([id, { id: nodeId, handle }]): Step => {
    const node = flow.nodes.get(nodeId)!
    const functionId = functionAround(nodeId, flow.nodes)
    let action: Action
    let outputs = flow.out(nodeId).map(edge => edge.sourceHandle)
    if (node.kind === 'function' || node.kind === 'functionCall') {
      const called = flow.nodes.get(node.kind === 'function' ? node.id : node.functionId) as FunctionNode
      const parameters = startingParameters(called)
      const given = node.kind === 'functionCall' ? node.values : undefined
      const values = parameters.map((parameter) => {
        const text = formulaText(given?.[parameter.id])
        return [parameter.id, text.trim() ? toValue(text, readable(nodeId), parameter.type, parameter.values) : startingValue(parameter)] as const
      })
      action = { kind: 'call', functionId: called.id, entry: handle, ...(parameters.length && { values: Object.fromEntries(values) }) }
      entered.set(called.id, { ...entered.get(called.id), [handle]: linkTo(flow.next(called.id, handle)) })
      // The wires inside of a box start at its inputs.
      outputs = outputs.filter(output => called.points.some(point => point.id === output && point.direction === 'out'))
    } else if (node.kind === 'if' || node.kind === 'switch') {
      action = checksOf(node, readable(nodeId))
    } else {
      action = withTrees(node, readable(nodeId)) as Action
    }
    const next = Object.fromEntries(outputs.map(output => [output, linkTo(flow.next(nodeId, output))]))
    return { id, nodeIds: [nodeId], action, next, ...(functionId && { functionId }) }
  })

  // Nothing calls the function for a trigger inside of it, so the parameters have what they start with. That's known already,
  // and a guard has no flow to ask.
  function startingValues(id: string) {
    const parameters = workedOut(parametersAround(id, flow.nodes), readable(id))
    return new Map(parameters.map(parameter => [parameter.id, startingValue(parameter)]))
  }

  const watches = new Map<string, Watch>()
  function watch(node: DetectionNode) {
    const tree = fill(withTrees(node, readable(node.id)), startingValues(node.id))
    watches.set(node.id, { nodeId: node.id, node: findOf(tree), every: tree.kind === 'triggerScreen' ? tree.every : literal('number', GUARD_PACE) })
  }

  // One for each output that leads somewhere.
  function entriesOf(trigger: TriggerNode): Entry[] {
    const values = startingValues(trigger.id)
    const functionId = functionAround(trigger.id, flow.nodes)
    const { seen = [], ...guard }: Partial<Guard & { seen: FindNode[] }> = guardOf(trigger.id, flow, reach.leads, readable) ?? {}
    const sources = [...seen, ...(trigger.kind === 'triggerScreen' ? [trigger] : [])]
    for (const id of guard.nodeIds ?? []) {
      const node = flow.nodes.get(id)!
      if (isFind(node)) watch(node)
    }
    if (trigger.kind === 'triggerScreen') watch(trigger)

    const outputs = trigger.kind === 'triggerScreen' ? flow.out(trigger.id).map(({ sourceHandle }) => sourceHandle) : ['out']
    return outputs.map((output) => {
      let first = linkTo(flow.next(trigger.id, output))
      for (const node of sources.toReversed()) {
        const { savePositionTo } = node
        const saveTextTo = 'saveTextTo' in node && soughtIn(node) === 'text' ? node.saveTextTo : undefined
        if (!savePositionTo && !saveTextTo) continue
        const id = [trigger.id, output, node.id, 'seen'].join(':')
        const action: Action = { kind: 'seen', watchId: node.id, ...(savePositionTo && { savePositionTo }), ...(saveTextTo && { saveTextTo }) }
        steps.push({ id, nodeIds: [node.id], action, next: { out: first }, ...(functionId && { functionId }) })
        first = { step: id }
      }
      return {
        nodeIds: [trigger.id],
        trigger: fill(withTrees(trigger, readable(trigger.id)), values),
        ...(trigger.kind === 'triggerScreen' && { output }),
        guard: fill(guard.condition && guard as Guard, values),
        first,
        ...(values.size && { values: Object.fromEntries(values) })
      }
    })
  }
  const entries = reach.triggers.flatMap(entriesOf)

  const used = new Set(steps.map(({ functionId }) => functionId))
  return {
    variables: workedOut(variables),
    parameters: [...used].flatMap(id => startingParameters(flow.nodes.get(id ?? ''))),
    ...(graph.onlyIn && { onlyIn: graph.onlyIn }),
    ...(graph.overrides && {
      overrides: {
        ...graph.overrides,
        ...(graph.overrides.clickRegion && { clickRegion: toValue(formulaText(graph.overrides.clickRegion), variables, 'region') })
      }
    }),
    entries,
    watches: [...watches.values()],
    steps,
    functions: [...entered].map(([id, entries]) => ({ id, name: nodeTitle(flow.nodes.get(id)!), entries }))
  }
}
