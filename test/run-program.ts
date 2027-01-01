import type { Link, Program, Step } from '~/lib/analyzer/program'
import type { Condition, LiteralValue, Value } from '~/types/space'

// Runs a program without a computer to control, to see whether two of them do the same. Knows only the kinds
// and functions that the tests use.

type Result = LiteralValue

export interface World {
  // What `random()` gives, one after another.
  randoms: number[]
  // The file name of the active program.
  app: string
  // Steps before it's stopped, for flows that never end.
  most?: number
}

const text = (value: Result) => typeof value === 'object' ? JSON.stringify(value) : String(value)

// What the flow of one trigger does, one line for each thing. Waits in a row count as one.
export function runEntry(program: Program, index: number, { randoms, app, most = 300 }: World): string[] {
  const lines: string[] = []
  const steps = new Map(program.steps.map(step => [step.id, step]))
  const values = new Map(program.variables.map(({ id, initial }) => [id, initial]))
  let next = 0
  let waited = 0
  const say = (line: string) => {
    if (waited) lines.push(`wait ${waited}`)
    waited = 0
    if (line) lines.push(line)
  }

  type Shares = Map<string, { value: Value, result?: Result }>
  function valueOf(value: Value, shares: Shares): Result {
    const get = (inner: Value) => valueOf(inner, shares)
    if (value.kind === 'literal') return value.value
    if (value.kind === 'variable') {
      const share = shares.get(value.variableId)
      if (!share) return calls.at(-1)!.parameters?.get(value.variableId) ?? values.get(value.variableId)!
      share.result ??= get(share.value)
      return share.result
    }
    if (value.kind === 'call' && value.function === 'random') {
      const [min, max] = value.args.map(get) as [number, number]
      return min + (max - min) * randoms[next++ % randoms.length]!
    }
    if (value.kind !== 'operation') throw new Error(`Can't run ${value.kind}`)
    const [left, right] = value.operands as [Value, Value]
    if (value.operator === '&&') return get(left) && get(right)
    if (value.operator === '||') return get(left) || get(right)
    const a = get(left)
    if (!right) return value.operator === '!' ? !a : -(a as number)
    const b = get(right)
    if ((value.operator === '/' || value.operator === '%') && b === 0) throw new RangeError('Divided by zero')
    const [x, y] = [a as number, b as number]
    const lower = (one: Result) => typeof one === 'string' ? one.toLowerCase() : one
    switch (value.operator) {
      case '+': return typeof a === 'string' || typeof b === 'string' ? text(a) + text(b) : x + y
      case '-': return x - y
      case '*': return x * y
      case '/': return x / y
      case '%': return x % y
      case '<': return x < y
      case '<=': return x <= y
      case '>': return x > y
      case '>=': return x >= y
      case '==': return lower(a) === lower(b)
      case '!=': return lower(a) !== lower(b)
      case 'contains': return text(a).toLowerCase().includes(text(b).toLowerCase())
      default: throw new Error(`Can't run ${value.operator}`)
    }
  }

  function holds(condition: Condition, shares: Shares): boolean {
    switch (condition.kind) {
      case 'formula': return valueOf(condition.value, shares) === true
      case 'activeWindow': return condition.windows.some(({ exe }) => exe?.text.toLowerCase() === app)
      case 'compare': {
        const [a, b] = [valueOf(condition.left, shares), valueOf(condition.right, shares)]
        return condition.matchCase || typeof a !== 'string' ? a === b : a.toLowerCase() === text(b).toLowerCase()
      }
      case 'group': {
        if (condition.match === 'all') return condition.conditions.every(inner => holds(inner, shares))
        return condition.conditions.some(inner => holds(inner, shares)) === (condition.match === 'any')
      }
    }
  }

  // Loops that are running, for each call.
  const calls: { from?: Step, loops: { id: string, left: number }[], parameters?: Map<string, Result> }[] = [{ loops: [] }]

  function run(step: Step): Link {
    const { action } = step
    if (action.kind === 'if') {
      const shares: Shares = new Map(action.shared.map(({ id, value }) => [id, { value }]))
      return step.next[action.branches.find(({ condition }) => holds(condition, shares))?.id ?? 'else']
    }
    if (action.kind === 'call') {
      const parameters = new Map(Object.entries(action.values ?? {}).map(([id, value]) => [id, valueOf(value, new Map())]))
      calls.push({ from: step, loops: [], parameters })
      return program.functions.find(({ id }) => id === action.functionId)!.entries[action.entry]
    }
    if (action.kind === 'loop') {
      const { loops } = calls.at(-1)!
      const at = loops.findIndex(({ id }) => id === step.id)
      const { repeat } = action
      const loop = loops[at] ?? { id: step.id, left: repeat.kind === 'count' ? valueOf(repeat.count, new Map()) as number : Infinity }
      if (at >= 0) loops.length = at
      const again = repeat.kind === 'while' ? holds(repeat.condition, new Map()) : loop.left-- > 0
      if (again) loops.push(loop)
      return step.next[again ? 'body' : 'done']
    }
    if (action.kind === 'end') return
    if (action.kind === 'setVariable') {
      const { parameters } = calls.at(-1)!
      const owner = parameters?.has(action.variableId!) ? parameters : values
      owner.set(action.variableId!, valueOf(action.value, new Map()))
    } else if (action.kind === 'wait') waited += valueOf(action.ms, new Map()) as number
    else if (action.kind === 'log') say(`log ${text(valueOf(action.message, new Map()))}`)
    else say(action.kind)
    return step.next.out
  }

  const { guard, trigger, first, values: starting } = program.entries[index]!
  calls[0]!.parameters = new Map(Object.entries(starting ?? {}).map(([id, value]) => [id, valueOf(value, new Map())]))
  try {
    const isIn = program.onlyIn?.some(({ exe }) => exe?.text.toLowerCase() === app) ?? true
    if (!isIn || (guard && !holds(guard.condition, new Map(guard.shared.map(({ id, value }) => [id, { value }]))))) return []
    lines.push(`start ${trigger.id}`)
    let link = first
    for (let count = 0; link; count++) {
      if (count >= most) return [...lines, 'stopped']
      if ('exit' in link) {
        const { from } = calls.pop()!
        if (!from) break
        link = from.next[link.exit]
      } else {
        link = run(steps.get(link.step)!)
      }
    }
    say('end')
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    say('mistake')
  }
  return lines
}
