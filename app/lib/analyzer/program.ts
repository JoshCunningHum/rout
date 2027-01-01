import { functionAround, parametersAround, parametersOf } from '~/lib/editor/functions'
import { getPath, setPath } from '~/lib/editor/paths'
import type { TriggerNode } from '~/lib/editor/triggers'
import { workedOut } from '~/lib/formula/evaluate'
import { converted, newGroup } from '~/lib/nodes/conditions'
import { definitionOf, nodeTitle } from '~/lib/nodes/registry'
import { fieldRule } from '~/lib/nodes/validation'
import { formulaText } from '~/lib/nodes/values'
import type { CanvasNode, Condition, FunctionNode, IfNode, SpaceGraph, SpaceOverrides, SwitchNode, Value, Variable, WindowMatch, WorkedVariable } from '~/types/space'
import type { Flow, Port, Reach } from './reach'
import { fill, startingValue, toCondition, toValue } from './values'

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

export interface Entry {
  nodeIds: string[]
  trigger: TriggerNode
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
  steps: Step[]
  functions: ProgramFunction[]
}

const FORMULAS = ['formula', 'numberFormula', 'position', 'region', 'color', 'program', 'path', 'formulas', 'condition']

// The node with its formulas as trees. The ones that aren't used, such as the count of a loop that runs
// forever, are left out.
function withTrees<Node extends CanvasNode>(node: Node, variables: Variable[]): Node {
  const fields = definitionOf(node.kind).fields.filter(({ input }) => FORMULAS.includes(input))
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
function guardOf(id: string, flow: Flow, leads: Reach['leads'], readable: (id: string) => Variable[]): Guard | undefined {
  const nodeIds = new Set<string>()
  const shared = new Map<string, Shared>()

  // Nothing when it always holds. `path` keeps guards in a circle from going around.
  function before(id: string, path: string[]): Condition | undefined {
    const wires = flow.into(id).filter(({ source }) => leads(source) && !path.includes(source))
    if (!wires.length) return
    const ways = wires.map(({ source, sourceHandle }) => {
      const node = flow.nodes.get(source) as IfNode | SwitchNode
      nodeIds.add(source)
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
  return condition && { nodeIds: [...nodeIds], shared: [...shared.values()], condition }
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
  function entryOf(trigger: TriggerNode): Entry {
    const parameters = workedOut(parametersAround(trigger.id, flow.nodes), readable(trigger.id))
    const values = new Map(parameters.map(parameter => [parameter.id, startingValue(parameter)]))
    return {
      nodeIds: [trigger.id],
      trigger: fill(withTrees(trigger, readable(trigger.id)), values),
      guard: fill(guardOf(trigger.id, flow, reach.leads, readable), values),
      first: linkTo(flow.next(trigger.id, 'out')),
      ...(parameters.length && { values: Object.fromEntries(values) })
    }
  }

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
    entries: reach.triggers.map(entryOf),
    steps,
    functions: [...entered].map(([id, entries]) => ({ id, name: nodeTitle(flow.nodes.get(id)!), entries }))
  }
}
