import { newGroup } from '~/lib/nodes/conditions'
import type { Condition, Value, Variable, WindowMatch } from '~/types/space'
import type { Action, Entry, Guard, Link, Program, Shared, Step } from './program'
import { fill, literal, mapInside, variablesIn } from './values'

// Takes out what a graph repeats, without changing what the script does. Each part gets a program and gives
// a new one. See docs/design/pipeline.md, Optimizing.

export function optimize(program: Program): Program {
  const result = [fillFixed, fillParameters, simplify, checkAppOnce, settleGuards, dropBranches, dropUnused, joinWaits, shareGuards]
    .reduce((result, change) => change(result), program)
  // What went away can have been the only thing that set a variable.
  return result.steps.length < program.steps.length ? optimize(result) : result
}

// Plain values

type Literal = Extract<Value, { kind: 'literal' }>
type Operation = Extract<Value, { kind: 'operation' }>

const plain = (value: Value | undefined) => value?.kind === 'literal' ? value : undefined
const isPlain = (type: Literal['type'], ...values: (Literal | undefined)[]) => values.every(value => value?.type === type)

// How other languages ignore upper and lower case differs outside of plain letters.
const isSimple = (text: unknown) => /^[\0-\x7f]*$/.test(String(text))

const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  '<': (a, b) => a < b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '>=': (a, b) => a >= b
}
const CALCULATE: Record<string, (a: number, b: number) => number> = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => a / b,
  '%': (a, b) => a % b
}
const FIND: Record<string, (a: string, b: string) => boolean> = {
  contains: (a, b) => a.includes(b),
  startsWith: (a, b) => a.startsWith(b),
  endsWith: (a, b) => a.endsWith(b)
}

// Dividing by zero stays, so it still shows up as a mistake. So does what is too large to be exact.
function numberOf(result: number): Literal | undefined {
  if (!Number.isFinite(result) || Object.is(result, -0) || (Number.isInteger(result) && !Number.isSafeInteger(result))) return
  return literal('number', result) as Literal
}

function isEqual(a: Literal, b: Literal, matchCase: boolean): boolean | undefined {
  if (a.type !== b.type) return
  if (a.type === 'number' || a.type === 'boolean') return a.value === b.value
  if (a.type !== 'text') return
  if (matchCase || a.value === b.value) return a.value === b.value
  return isSimple(a.value) && isSimple(b.value) ? String(a.value).toLowerCase() === String(b.value).toLowerCase() : undefined
}

// As `+` joins it. Decimals are left to the script.
const joins = (value: Literal) => value.type === 'text' || value.type === 'boolean' || (value.type === 'number' && Number.isSafeInteger(value.value))

function worked({ operator, operands }: Operation): Value | undefined {
  const [left, right] = operands as [Value, Value | undefined]
  const [a, b] = [plain(left), plain(right)]
  if (!right) {
    if (operator === '!' && isPlain('boolean', a)) return literal('boolean', !a!.value)
    return operator === '-' && isPlain('number', a) ? numberOf(-Number(a!.value)) : undefined
  }
  if (operator === '&&' || operator === '||') {
    // With this on one side, only the other one matters.
    const neutral = operator === '&&'
    if (isPlain('boolean', a)) return a!.value === neutral ? right : a
    return isPlain('boolean', b) && b!.value === neutral ? left : undefined
  }
  if (!a || !b) return
  if (operator === '==' || operator === '!=') {
    const same = isEqual(a, b, false)
    return same === undefined ? undefined : literal('boolean', same === (operator === '=='))
  }
  if (isPlain('number', a, b)) {
    const [x, y] = [Number(a.value), Number(b.value)]
    if (COMPARE[operator]) return literal('boolean', COMPARE[operator](x, y))
    return CALCULATE[operator] && numberOf(CALCULATE[operator](x, y))
  }
  if (operator === '+' && (a.type === 'text' || b.type === 'text') && joins(a) && joins(b)) return literal('text', `${a.value}${b.value}`)
  if (FIND[operator] && isPlain('text', a, b) && isSimple(a.value) && isSimple(b.value)) {
    return literal('boolean', FIND[operator](String(a.value).toLowerCase(), String(b.value).toLowerCase()))
  }
}

const known = (value: boolean): Condition => ({ kind: 'formula', value: literal('boolean', value) })

// Whether it always or never holds. Nothing when that isn't clear.
function resultOf(condition: Condition): boolean | undefined {
  const value = condition.kind === 'formula' ? plain(condition.value) : undefined
  return value?.type === 'boolean' ? value.value === true : undefined
}

// What comes after a part that decides it is never looked at.
function settled({ match, conditions }: Extract<Condition, { kind: 'group' }>): Condition {
  const decides = match !== 'all'
  const parts: Condition[] = []
  for (const condition of conditions) {
    const result = resultOf(condition)
    if (result === undefined || result === decides) parts.push(condition)
    if (result === decides) break
  }
  const [first] = parts
  if (!first) return known(match !== 'any')
  if (resultOf(first) === decides) return known(match === 'any')
  return parts.length === 1 && match !== 'none' ? first : newGroup(match, parts)
}

// Everything in this that is known already.
function simple<Source>(source: Source): Source {
  if (typeof source !== 'object' || source === null) return source
  const inner = mapInside(source, simple) as object
  const change = (): unknown => {
    if (!('kind' in inner)) return
    if (inner.kind === 'operation') return worked(inner as Operation)
    if (inner.kind === 'group' && 'conditions' in inner) return settled(inner as Extract<Condition, { kind: 'group' }>)
    if (inner.kind !== 'compare') return
    const { left, operator, right, matchCase } = inner as Extract<Condition, { kind: 'compare' }>
    const [a, b] = [plain(left), plain(right)]
    const same = operator === '==' && a && b ? isEqual(a, b, matchCase) : undefined
    return same === undefined ? undefined : known(same)
  }
  return (change() ?? inner) as Source
}

// A shared value that is plain goes where it's used, and one that nothing uses goes away.
function settleShared<Source extends { shared: Shared[] }>(source: Source): Source {
  if (!source.shared.length) return source
  const { shared, ...checks } = source
  const values = new Map(shared.filter(({ value }) => plain(value)).map(({ id, value }) => [id, value]))
  const filled = values.size ? simple(fill(checks, values)) : checks
  const used = variablesIn(filled)
  return { ...filled, shared: shared.filter(({ id }) => used.has(id)) } as Source
}

// Whether a script node can use this variable.
function scriptsUse({ steps }: Pick<Program, 'steps'>): (variable: Variable) => boolean {
  const scripts = steps.flatMap(({ action }) => action.kind === 'script' ? [action.code.toLowerCase()] : [])
  // One that doesn't name them, such as `vars.%name%`, could use any.
  if (scripts.some(code => /\bvars\b(?!\.\w)/.test(code))) return () => true
  return ({ name }) => scripts.some(code => code.includes(name.toLowerCase()))
}

// Steps have the id itself where they set or save to a variable or parameter.
export const writtenIn = (steps: readonly Step[]): Set<string> =>
  new Set(steps.flatMap(({ action }) => Object.values(action)).filter(value => typeof value === 'string'))

// A variable that nothing sets always has its first value.
function fillFixed(program: Program): Program {
  const { variables, overrides, entries, watches, steps } = program
  const isInScript = scriptsUse(program)
  const written = writtenIn(steps)
  const values = new Map(variables.flatMap((variable): [string, Value][] => {
    const { id, type, initial } = variable
    const isPlain = type === typeof initial || (type === 'text' && typeof initial === 'string')
    return isPlain && !written.has(id) && !isInScript(variable) ? [[id, literal(type, initial as string | number | boolean)]] : []
  }))
  if (!values.size) return program
  return { ...program, ...fill({ ...(overrides && { overrides }), entries, watches, steps }, values) }
}

// A parameter that gets the same plain value from every call, and from every trigger inside of the function, unless something
// sets it. Calls still say what they give, for the log.
function fillParameters(program: Program): Program {
  const given = [...program.entries.map(({ values }) => values), ...program.steps.map(({ action }) => action.kind === 'call' ? action.values : undefined)]
  const written = writtenIn(program.steps)
  const values = new Map(program.parameters.flatMap(({ id }): [string, Value][] => {
    if (written.has(id)) return []
    const [first, ...others] = given.flatMap(values => values?.[id] ?? []).map(plain)
    const isSame = first && typeof first.value !== 'object' && others.every(other => other?.type === first.type && other.value === first.value)
    return isSame ? [[id, first]] : []
  }))
  const steps = fill(program.steps, values)
  // What it's filled in to can be what a call in that function gives on.
  return steps === program.steps ? program : fillParameters({ ...program, steps })
}

function simplify(program: Program): Program {
  const { overrides, entries, steps, ...rest } = simple(program)
  return {
    ...rest,
    ...(overrides && { overrides }),
    entries: entries.map(entry => entry.guard ? { ...entry, guard: settleShared(entry.guard) } : entry),
    steps: steps.map(step => step.action.kind === 'if' ? { ...step, action: settleShared(step.action) } : step)
  }
}

// Guards

const windowKey = ({ title, exe, class: className }: WindowMatch) => JSON.stringify([title, exe, className].map(part =>
  part?.text ? [part.compare, part.matchCase, part.matchCase || part.compare === 'regex' ? part.text : part.text.toLowerCase()] : null))

// The apps of the space are checked for every trigger, so a guard doesn't have to do it again.
function checkAppOnce(program: Program): Program {
  if (!program.onlyIn?.length) return program
  const apps = program.onlyIn.map(windowKey)
  const change = (inner: unknown): unknown => {
    if (typeof inner !== 'object' || inner === null) return inner
    if ('kind' in inner && inner.kind === 'activeWindow') {
      const windows = new Set((inner as Extract<Condition, { kind: 'activeWindow' }>).windows.map(windowKey))
      return apps.every(app => windows.has(app)) ? known(true) : inner
    }
    return mapInside(inner, change)
  }
  return { ...program, entries: program.entries.map(entry => entry.guard ? { ...entry, guard: settleShared(simple(change(entry.guard) as Guard)) } : entry) }
}

// A guard that always holds isn't needed, and a trigger behind one that never does can't fire.
function settleGuards(program: Program): Program {
  return {
    ...program,
    entries: program.entries.flatMap((entry): Entry[] => {
      const result = entry.guard && resultOf(entry.guard.condition)
      if (result === undefined) return [entry]
      const { guard: _, ...open } = entry
      return result ? [open] : []
    })
  }
}

// The same condition is one object, whichever triggers are behind it.
function shareGuards(program: Program): Program {
  // The value of a Switch is named after its node.
  const keyOf = ({ condition, shared }: Guard) =>
    shared.reduce((key, { id }, index) => key.replaceAll(JSON.stringify(id), `#${index}`), JSON.stringify([condition, shared]))
  const guards = new Map<string, Guard>()
  for (const { guard } of program.entries) {
    if (!guard) continue
    const same = guards.get(keyOf(guard)) ?? guard
    guards.set(keyOf(guard), { ...same, nodeIds: [...new Set([...same.nodeIds, ...guard.nodeIds])] })
  }
  return { ...program, entries: program.entries.map(entry => entry.guard ? { ...entry, guard: guards.get(keyOf(entry.guard)) } : entry) }
}

// Steps

const stepOf = (link: Link) => link && 'step' in link ? link.step : undefined

function mapLinks(program: Program, change: (link: Link) => Link): Program {
  const all = (links: Record<string, Link>) => Object.fromEntries(Object.entries(links).map(([key, link]) => [key, change(link)]))
  return {
    ...program,
    entries: program.entries.map(entry => ({ ...entry, first: change(entry.first) })),
    steps: program.steps.map(step => ({ ...step, next: all(step.next) })),
    functions: program.functions.map(item => ({ ...item, entries: all(item.entries) }))
  }
}

// Branches that never match, those after one that always does, and End.
function dropBranches(program: Program): Program {
  // Where a step that isn't needed leads to, such as an If with only one way left.
  const ways = new Map<string, Link>()
  const steps = program.steps.map((step): Step => {
    // Nothing after a step ends the flow too.
    if (step.action.kind === 'end') ways.set(step.id, undefined)
    if (step.action.kind !== 'if') return step
    const branches: typeof step.action.branches = []
    let last = 'else'
    for (const branch of step.action.branches) {
      const result = resultOf(branch.condition)
      if (result === undefined) branches.push(branch)
      if (result) {
        last = branch.id
        break
      }
    }
    if (!branches.length) ways.set(step.id, step.next[last])
    if (branches.length === step.action.branches.length) return step
    return {
      ...step,
      action: settleShared({ ...step.action, branches }),
      next: { ...Object.fromEntries(branches.map(({ id }) => [id, step.next[id]])), else: step.next[last] }
    }
  })

  // Nothing when it goes around forever, which it then keeps doing.
  const endOf = (id: string): { link: Link } | undefined => {
    const seen = new Set<string>()
    let link: Link = { step: id }
    for (let at = stepOf(link); at && ways.has(at); at = stepOf(link)) {
      if (seen.has(at)) return
      seen.add(at)
      link = ways.get(at)
    }
    return { link }
  }
  const ends = new Map([...ways.keys()].map(id => [id, endOf(id)]))
  const resolve = (link: Link): Link => {
    const end = ends.get(stepOf(link) ?? '')
    return end ? end.link : link
  }
  return mapLinks({ ...program, steps: steps.filter(({ id }) => !ends.get(id)) }, resolve)
}

// Steps, functions and variables that nothing gets to anymore, or never did.
function dropUnused(program: Program): Program {
  const steps = new Map(program.steps.map(step => [step.id, step]))
  const functions = new Map(program.functions.map(item => [item.id, item]))
  const reached = new Set<string>()
  const entered = new Map<string, Set<string>>()
  const waiting = program.entries.map(({ first }) => first)
  while (waiting.length) {
    const step = steps.get(stepOf(waiting.pop()) ?? '')
    if (!step || reached.has(step.id)) continue
    reached.add(step.id)
    waiting.push(...Object.values(step.next))
    if (step.action.kind === 'call') {
      const { functionId, entry } = step.action
      entered.set(functionId, (entered.get(functionId) ?? new Set()).add(entry))
      waiting.push(functions.get(functionId)?.entries[entry])
    }
  }

  const kept = program.steps.filter(({ id }) => reached.has(id))
  const seen = new Set([...program.entries.flatMap(({ trigger, guard }) => [trigger.id, ...watchesIn(guard?.condition)]),
    ...kept.flatMap(({ action }) => action.kind === 'seen' ? [action.watchId] : [])])
  const result = {
    ...program,
    watches: program.watches.filter(({ nodeId }) => seen.has(nodeId)),
    steps: kept,
    functions: program.functions.filter(({ id }) => entered.has(id)).map(item => ({
      ...item,
      entries: Object.fromEntries(Object.entries(item.entries).filter(([entry]) => entered.get(item.id)!.has(entry)))
    }))
  }
  return { ...result, variables: usedVariables(result) }
}

function watchesIn(condition: Condition | undefined): string[] {
  if (condition?.kind === 'onScreen') return [condition.nodeId]
  return condition?.kind === 'group' ? condition.conditions.flatMap(watchesIn) : []
}

function usedVariables({ variables, overrides, entries, watches, steps }: Program) {
  const isInScript = scriptsUse({ steps })
  // By id, so this also finds the ones that something is saved to.
  const text = JSON.stringify([overrides, entries, watches, steps])
  return variables.filter(variable => text.includes(JSON.stringify(variable.id)) || isInScript(variable))
}

const fixedWait = (action: Action) => {
  const ms = action.kind === 'wait' ? plain(action.ms)?.value : undefined
  return typeof ms === 'number' && Number.isSafeInteger(ms) && ms >= 0 ? ms : undefined
}

// Waits with a known time that follow each other, unless something else leads to the second one.
function joinWaits(program: Program): Program {
  const uses = new Map<string, number>()
  mapLinks(program, (link) => {
    const id = stepOf(link)
    if (id) uses.set(id, (uses.get(id) ?? 0) + 1)
    return link
  })

  const steps = new Map(program.steps.map(step => [step.id, step]))
  for (const { id } of program.steps) {
    for (;;) {
      const step = steps.get(id)
      const next = step && steps.get(stepOf(step.next.out) ?? '')
      if (!next || next === step || uses.get(next.id) !== 1 || next.functionId !== step.functionId) break
      const [first, second] = [fixedWait(step.action), fixedWait(next.action)]
      if (first === undefined || second === undefined || step.action.kind !== 'wait') break
      const { label: _, ...action } = step.action
      steps.set(id, { ...step, nodeIds: [...step.nodeIds, ...next.nodeIds], action: { ...action, ms: literal('number', first + second) }, next: next.next })
      steps.delete(next.id)
    }
  }
  return { ...program, steps: [...steps.values()] }
}
