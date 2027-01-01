import { functionAround, linkProblems, parametersAround, parametersOf } from '~/lib/editor/functions'
import { getPath } from '~/lib/editor/paths'
import { isTrigger, type TriggerNode } from '~/lib/editor/triggers'
import { tokenAt, tryParse } from '~/lib/formula/parse'
import { bareKey, splitKeys } from '~/lib/keys'
import { converted } from '~/lib/nodes/conditions'
import { allFields, definitionOf, nodeInputs, nodeTitle, type NodeField, type SummaryContext } from '~/lib/nodes/registry'
import { isDetection, isFind, soughtIn } from '~/lib/nodes/sought'
import { formulaProblem, nodeProblems, patternProblem, variableProblems, windowsProblem } from '~/lib/nodes/validation'
import { conditionText, formulaText, stripBrackets, windowText } from '~/lib/nodes/values'
import { unknownKeys } from '~/lib/translators/ahk/keys'
import type { CanvasNode, Condition, IfNode, NodeOf, SpaceGraph, Value, Variable } from '~/types/space'
import { conflictsOf } from './conflicts'
import { follow, type Flow, type Reach } from './reach'

// What is wrong in a space. See docs/design/pipeline.md, Problems.

export type ProblemCode
  = | 'mistake' | 'empty' | 'link' | 'variable' | 'settings'
    | 'notReachable' | 'sameInput' | 'startsAnother' | 'neverMatches' | 'noWait' | 'cannotHold'
    | 'staysDown' | 'wholeScreen' | 'variableInCommand'

export interface Problem {
  // An error keeps the space from running.
  severity: 'error' | 'warning'
  code: ProblemCode
  message: string
  // Where it is. Neither for the settings of the space.
  nodeId?: string
  variableId?: string
  // Off for an error in a node that no flow gets to, which doesn't stop the rest.
  counts: boolean
}

type Variables = readonly Variable[]

// Empty

const EMPTY: Partial<Record<NodeField['input'], string>> = {
  keys: 'Type the keys',
  variable: 'Pick a variable',
  node: 'Pick where it continues',
  screen: 'Pick a screen',
  dateTime: 'Pick a date and time',
  position: 'Pick a position',
  region: 'Pick a region',
  color: 'Pick a color',
  program: 'Pick a program',
  path: 'Pick a file or folder',
  formula: 'Fill this in',
  numberFormula: 'Fill this in'
}

// Optional in the form, but nothing works without them.
const NEEDED = ['variableId', 'target', 'screen']

function emptyIn(condition: Condition): string | undefined {
  if (condition.kind === 'activeWindow') return condition.windows.some(windowText) ? undefined : 'Pick a window'
  if (condition.kind === 'group') return condition.conditions.length ? condition.conditions.map(emptyIn).find(Boolean) : 'This block is empty'
  if (condition.kind === 'compare') return formulaText(condition.left).trim() && formulaText(condition.right).trim() ? undefined : 'Fill this in'
  return conditionText(condition).trim() ? undefined : 'Fill this in'
}

function emptyField(node: CanvasNode, field: NodeField): string | undefined {
  // Those with `required` are checked with the other mistakes.
  if (field.required || (field.optional && !NEEDED.includes(field.path))) return
  const value = getPath(node, field.path)
  if (field.input === 'condition') return emptyIn(value as Condition)
  if (field.input === 'windows') return (value as NodeOf<'focusWindow'>['find']).some(windowText) ? undefined : 'Pick a window'
  const text = typeof value === 'object' && value !== null && 'kind' in value ? formulaText(value as Value) : value
  return text === undefined || (typeof text === 'string' && !text.trim()) ? EMPTY[field.input] : undefined
}

function emptyProblems(node: CanvasNode): string[] {
  const fields = allFields(node).filter(field => field.when?.(node) ?? true)
  const rows = node.kind === 'if'
    ? node.branches.map(({ label, condition }, index) => [label || `Condition ${index + 1}`, emptyIn(condition)])
    : node.kind === 'switch'
      ? node.cases.map(({ label, comparand }, index) => [label || `Case ${index + 1}`, formulaText(comparand).trim() ? undefined : 'Fill this in'])
      : []
  return [...fields.map(field => [field.label, emptyField(node, field)]), ...rows]
    .flatMap(([name, problem]) => problem ? [`${name}: ${problem}`] : [])
}

// Warnings in one node

// Two of the same formula can give something else each time.
const CHANGES = /\b(random|random_point)\s*\(/i

// The same for conditions that always give the same answer.
function sameAs(condition: Condition): string {
  switch (condition.kind) {
    case 'group': return `${condition.match}(${condition.conditions.map(sameAs).join()})`
    case 'activeWindow': return JSON.stringify(condition.windows)
    case 'compare': if (condition.matchCase) return JSON.stringify([sidesOf(condition.left), condition.operator, sidesOf(condition.right)])
  }
  return withoutSpaces(stripBrackets(conditionText(condition)))
}

const sidesOf = (value: Value) => withoutSpaces(formulaText(value))

// Spaces outside of quotes don't matter.
function withoutSpaces(text: string): string {
  let result = ''
  for (let at = 0; at < text.length;) {
    const part = tokenAt(text, at)?.text ?? text[at]!
    if (part.trim()) result += `${part} `
    at += part.length
  }
  return result
}

function alwaysGives(condition: Condition): boolean | undefined {
  if (condition.kind === 'group' || condition.kind === 'activeWindow' || condition.kind === 'onScreen') return
  const expression = tryParse(conditionText(condition))
  return expression?.kind === 'literal' && typeof expression.value === 'boolean' ? expression.value : undefined
}

function neverMatching(node: CanvasNode): string[] {
  if (node.kind !== 'if' && node.kind !== 'switch') return []
  const word = node.kind === 'if' ? 'Condition' : 'Case'
  const { branches } = node.kind === 'if' ? node : converted(node) as IfNode
  const nameOf = (index: number) => branches[index]!.label || `${word} ${index + 1}`
  const seen = new Map<string, number>()
  let always: number | undefined
  return branches.flatMap(({ condition }, index) => {
    if (emptyIn(condition)) return []
    if (always !== undefined) return [`${nameOf(index)} can never match, since ${nameOf(always)} always does`]
    const gives = alwaysGives(condition)
    if (gives) always = index
    if (gives === false) return [`${nameOf(index)} can never match`]
    const key = sameAs(condition)
    const same = seen.get(key)
    if (same !== undefined) return [`${nameOf(index)} can never match, since it's the same as ${nameOf(same)}`]
    if (!CHANGES.test(key)) seen.set(key, index)
    return []
  })
}

const isZero = (value: Value) => Number(formulaText(value).trim() || NaN) === 0

// Whether a flow can spend time here.
function takesTime(node: CanvasNode): boolean {
  switch (node.kind) {
    case 'wait': return !isZero(node.ms)
    case 'triggerKey':
    case 'triggerMouse':
    case 'triggerTime':
    case 'triggerScreen':
    case 'focusWindow':
    case 'detectImage':
    case 'detectPixel':
    case 'detectText': return node.waitTimeoutMS !== 0
    case 'runCommand': return node.waitTimeoutMS !== 0
    case 'openProgram': return node.waitForExit
    case 'drag':
    case 'moveMouse': return node.motion !== 'jump'
    default: return false
  }
}

function runsWithoutWait(node: CanvasNode, flow: Flow): boolean {
  return node.kind === 'loop' && node.repeat.kind === 'forever'
    && follow(flow, [flow.next(node.id, 'body')], other => other.id === node.id || takesTime(other)).nodes.has(node.id)
}

// Everything that lets go of something, by the key or button.
function released(node: CanvasNode): string[] {
  if (node.kind === 'pressKeys') return splitKeys(node.keys).map(bareKey)
  return node.kind === 'click' ? [`mouse ${node.button}`] : []
}

const isDown = (node: CanvasNode) => (node.kind === 'pressKeys' || node.kind === 'click') && node.mode === 'down'
const isUp = (node: CanvasNode) => (node.kind === 'pressKeys' || node.kind === 'click') && node.mode === 'up'

// All of them

export function problemsOf(graph: SpaceGraph, flow: Flow, reach: Reach, reachable: Reach, context: SummaryContext): Problem[] {
  const variables: Variables = graph.variables
  const errors: Problem[] = []
  const warnings: Problem[] = []
  const warn = (code: ProblemCode, nodeId: string, message: string) => warnings.push({ severity: 'warning', code, nodeId, message, counts: true })

  for (const node of graph.nodes) {
    const counts = reach.nodes.has(node.id)
    const add = (code: ProblemCode, messages: string[]) =>
      errors.push(...messages.map((message): Problem => ({ severity: 'error', code, message, nodeId: node.id, counts })))
    const called = node.kind === 'functionCall' ? parametersOf(flow.nodes.get(node.functionId)) : []
    add('mistake', nodeProblems(node, [...variables, ...parametersAround(node.id, flow.nodes)], called))
    if (node.kind === 'triggerKey' || node.kind === 'pressKeys') add('mistake', unknownKeys(node.keys).map(key => `Keys: AutoHotkey has no key ${key}`))
    add('empty', emptyProblems(node))
    add('link', linkProblems(node, flow.nodes))
    if (node.kind === 'goTo' && node.target) {
      const { nodeId, handleId } = node.target
      const target = flow.nodes.get(nodeId)
      // An output of a function can only be used from inside of it, which `linkProblems` checks.
      if (!target || !nodeInputs(target, context).some(({ id }) => id === handleId)) add('link', ['Where this continues was deleted'])
    }
  }

  for (const variable of variables) {
    for (const message of Object.values(variableProblems(variable, variables))) {
      if (message) errors.push({ severity: 'error', code: 'variable', message, variableId: variable.id, counts: true })
    }
  }

  const inside = new Set([...reach.nodes].map(id => functionAround(id, flow.nodes)))
  for (const node of graph.nodes) {
    const parameters = parametersOf(node)
    for (const parameter of parameters) {
      for (const message of Object.values(variableProblems(parameter, [...variables, ...parameters]))) {
        if (message) errors.push({ severity: 'error', code: 'variable', message: `Parameter ${parameter.name}: ${message}`, nodeId: node.id, counts: reach.nodes.has(node.id) || inside.has(node.id) })
      }
    }
  }

  const { clickRegion, unexpectedWindow } = graph.overrides ?? {}
  const inSettings = [
    ['Apps', windowsProblem(graph.onlyIn ?? [])],
    ['Unexpected windows', unexpectedWindow?.titles.map(patternProblem).find(Boolean)],
    ['Click region', clickRegion && formulaProblem(formulaText(clickRegion), variables, { type: 'region', required: 'Pick a region' })?.message]
  ]
  for (const [name, message] of inSettings) {
    if (message) errors.push({ severity: 'error', code: 'settings', message: `${name}: ${message}`, counts: true })
  }

  // In the nodes that are used

  const used = graph.nodes.filter(node => reach.nodes.has(node.id))
  const goesUp = new Set(used.filter(isUp).flatMap(released))
  const starts = new Set(reach.triggers.map(({ id }) => id))
  for (const node of used) {
    neverMatching(node).forEach(message => warn('neverMatches', node.id, message))
    if (runsWithoutWait(node, flow)) warn('noWait', node.id, 'This runs forever without a wait in it')
    if (node.kind === 'triggerKey' && !starts.has(node.id) && node.waitTimeoutMS === 0 && splitKeys(node.keys).length > 1) {
      warn('cannotHold', node.id, 'This doesn\'t wait, but several keys in a row can\'t be held down already')
    }
    if (isDown(node) && released(node).some(input => !goesUp.has(input))) {
      warn('staysDown', node.id, node.kind === 'click' ? 'Nothing lets go of this button' : 'Nothing lets go of these keys')
    }
    if (isDetection(node) && soughtIn(node) !== 'pixel' && !formulaText(node.region).trim()) {
      const isWatched = starts.has(node.id) || (isFind(node) && reach.leads(node.id))
      if (isWatched) warn('wholeScreen', node.id, 'This keeps looking at a whole screen, which is slow')
      else if (soughtIn(node) === 'image') warn('wholeScreen', node.id, 'This looks at a whole screen, which is slow')
    }
    if (node.kind === 'runCommand' && usesVariable(formulaText(node.command))) {
      warn('variableInCommand', node.id, 'What is in the variable runs as part of the command')
    }
  }

  const nameOf = (node: TriggerNode) => node.label || definitionOf(node.kind).summary(node, context) || nodeTitle(node, context)
  for (const { triggers: [short, long], isStart } of conflictsOf(flow, reach)) {
    // Their names are often the same, since it's the same input.
    const other = (node: TriggerNode) => node.label ? `"${node.label}"` : 'another trigger'
    if (isStart) {
      warn('startsAnother', short.id, `${nameOf(long)} starts with the same keys, and both can fire`)
      warn('startsAnother', long.id, `${nameOf(short)} is the start of these keys, and both can fire`)
    } else {
      // The upper one comes first.
      warn('sameInput', short.id, `Same input as ${other(long)}. When both can fire, only this one runs, since it's higher up`)
      warn('sameInput', long.id, `Same input as ${other(short)}. When both can fire, only that one runs, since it's higher up`)
    }
  }

  notReachable(graph, flow, reachable).forEach(({ id, message }) => warn('notReachable', id, message))
  return [...errors.filter(({ counts }) => counts), ...warnings, ...errors.filter(({ counts }) => !counts)]
}

function usesVariable(text: string): boolean {
  for (let at = 0; at < text.length;) {
    const token = tokenAt(text, at)
    if (token?.kind === 'variable') return true
    at = token?.end ?? at + 1
  }
  return false
}

// `reachable` also goes through nodes that are off, since turning one off was a choice. Only the start of
// each loose flow is listed, not everything after it.
function notReachable({ nodes }: SpaceGraph, flow: Flow, reachable: Reach): { id: string, message: string }[] {
  const all = new Map(nodes.map(node => [node.id, node]))
  const used = new Set(reachable.nodes)
  // A trigger inside a function can start there, without a call.
  for (const id of reachable.nodes) {
    const around = functionAround(id, all)
    if (around) used.add(around)
  }

  const loose = nodes.filter(({ id, kind }) => {
    if (kind === 'comment' || kind === 'group' || used.has(id)) return false
    const around = functionAround(id, all)
    return !around || used.has(around)
  })
  const jumps = Map.groupBy(nodes.flatMap(node => node.kind === 'goTo' && node.target ? { from: node.id, to: node.target.nodeId } : []), ({ to }) => to)
  const isLoose = new Set(loose.map(({ id }) => id))
  const before = (id: string) => [...flow.into(id).map(({ source }) => source), ...(jumps.get(id) ?? []).map(({ from }) => from)]
    .filter(other => other !== id && isLoose.has(other))

  // Everything after a start is covered by it. What is left goes around in a circle, and starts at a
  // trigger if there is one.
  const starts = loose.filter(({ id }) => !before(id).length)
  const covered = new Set<string>()
  const cover = (id: string) => {
    const waiting = [id]
    for (let at = waiting.pop(); at; at = waiting.pop()) {
      if (covered.has(at) || !isLoose.has(at)) continue
      covered.add(at)
      const node = all.get(at)!
      waiting.push(...flow.out(at).map(({ target }) => target))
      if (node.kind === 'goTo' && node.target) waiting.push(node.target.nodeId)
    }
  }
  starts.forEach(({ id }) => cover(id))
  for (const node of loose.toSorted((a, b) => Number(isTrigger(b)) - Number(isTrigger(a)))) {
    if (covered.has(node.id)) continue
    starts.push(node)
    cover(node.id)
  }

  return starts.map((node) => {
    if (node.kind === 'function') return { id: node.id, message: 'Nothing uses this function' }
    // With something before it, a trigger waits in the middle of that flow.
    return { id: node.id, message: isTrigger(node) ? 'A flow leads back into this trigger, so it starts nothing' : 'No trigger leads here' }
  })
}
