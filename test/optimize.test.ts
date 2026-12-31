import { describe, expect, it } from 'vitest'
import { analyze } from '~/lib/analyzer/analyze'
import { optimize } from '~/lib/analyzer/optimize'
import { literal, toValue } from '~/lib/analyzer/values'
import type { Program, Step } from '~/lib/analyzer/program'
import { createNode } from '~/lib/nodes/registry'
import { draft, emptyCondition } from '~/lib/nodes/values'
import { emptyGraph } from '~/lib/spaces/store'
import type { CanvasNode, Condition, GraphEdge, NodeKind, SpaceGraph, Variable, WindowMatch } from '~/types/space'
import { runEntry } from './run-program'

const variables: Variable[] = [
  { id: 'v1', name: 'health', type: 'number', initial: 100 },
  { id: 'v2', name: 'name', type: 'text', initial: '' }
]

type Spec = [id: string, kind: NodeKind, change?: object]

const FILLED: Partial<Record<NodeKind, object>> = {
  triggerKey: { keys: '<F5>' },
  wait: { ms: draft('100') },
  log: { message: draft('\'hi\'') },
  function: { points: [{ id: 'in', label: 'in', direction: 'in', offset: 50 }, { id: 'out', label: 'out', direction: 'out', offset: 50 }] }
}

function programOf(specs: Spec[], wires: string[], rest: Partial<SpaceGraph> = {}): Program {
  const nodes = specs.map(([id, kind, change], index) => ({ ...createNode(kind, { x: 0, y: index }), ...FILLED[kind], ...change, id }) as CanvasNode)
  const edges = wires.map((wire): GraphEdge => {
    const [[source, sourceHandle = 'out'], [target, targetHandle = 'in']] = wire.split(' > ').map(end => end.split('.')) as [string[], string[]]
    return { id: wire, source: source!, sourceHandle, target: target!, targetHandle }
  })
  const { program, problems } = analyze({ ...emptyGraph(), variables, nodes, edges, ...rest })
  if (!program) throw new Error(problems.map(({ message }) => message).join())
  return program
}

// Something else sets `$health` here, or it would be as good as a plain number.
function optimized(...args: Parameters<typeof programOf>): Program {
  const program = programOf(...args)
  const setter = programOf([['zk', 'triggerKey'], ['zs', 'setVariable', { variableId: 'v1', value: draft('random(1, 2)') }]], ['zk > zs'])
  const { entries, steps, ...rest } = optimize({ ...program, entries: [...program.entries, ...setter.entries], steps: [...program.steps, ...setter.steps] })
  return { ...rest, entries: entries.filter(({ trigger }) => trigger.id !== 'zk'), steps: steps.filter(({ id }) => id !== 'zs') }
}
const ids = ({ steps }: Program) => steps.map(({ id }) => id).sort().join(' ')
const stepOf = ({ steps }: Program, id: string) => steps.find(step => step.id === id) as Step
const rows = (...texts: string[]) => ({ branches: texts.map((text, index) => ({ id: `r${index}`, condition: emptyCondition(text) })) })
const app = (text: string): WindowMatch => ({ exe: { compare: 'equals', text, matchCase: false } })
const inApp = (...exe: string[]) => ({ branches: [{ id: 'r0', condition: { kind: 'activeWindow', windows: exe.map(app) } }] })
const wait = (ms: string) => ({ ms: draft(ms) })

describe('plain values', () => {
  const worked = (text: string) => {
    const program = optimized([['k', 'triggerKey'], ['l', 'log', { message: draft(text) }]], ['k > l'])
    const { action } = stepOf(program, 'l')
    return action.kind === 'log' ? action.message : undefined
  }

  it.each([
    ['2 * 500', 'number', 1000], ['-(2 + 3) % 3', 'number', -2], ['7 / 2', 'number', 3.5],
    ['\'a\' + 1 + true', 'text', 'a1true'], ['\'Ranked\' contains \'RANK\'', 'boolean', true],
    ['2 < 3 && !(1 == 1)', 'boolean', false], ['\'A\' != \'a\'', 'boolean', false]
  ] as const)('works out %s', (text, type, value) => {
    expect(worked(text)).toEqual(literal(type, value))
  })

  it.each(['1 / 0', '5 % 0', '$health * 2', 'random(1, 2)', '9007199254740991 + 1', '\'é\' == \'É\'', '\'a\' + 0.1', '-0', '$health > 1 && false'])('leaves %s', (text) => {
    expect(worked(text)).toEqual(toValue(text, variables))
  })

  it('works out only the known part', () => {
    expect(worked('$health > 2 * 5')).toEqual(toValue('$health > 10', variables))
    expect(worked('true && $health > 1')).toEqual(toValue('$health > 1', variables))
    expect(worked('false && 1 / 0 > 1')).toEqual(literal('boolean', false))
  })
})

describe('branches', () => {
  const chain = (...texts: string[]) => optimized(
    [['k', 'triggerKey'], ['i', 'if', rows(...texts)], ...texts.map((_, index): Spec => [`l${index}`, 'log']), ['e', 'log']],
    ['k > i', ...texts.map((_, index) => `i.r${index} > l${index}`), 'i.else > e'])

  it('leaves out one that never matches, and what is behind it', () => {
    const program = chain('1 > 2', '$health < 5')
    expect(ids(program)).toBe('e i l1')
    expect(stepOf(program, 'i')).toMatchObject({ action: { branches: [{ id: 'r1' }] }, next: { r1: { step: 'l1' }, else: { step: 'e' } } })
  })

  it('leaves out what is after one that always matches', () => {
    const program = chain('$health < 5', 'true', '$health < 9')
    expect(ids(program)).toBe('i l0 l1')
    expect(stepOf(program, 'i').next).toEqual({ r0: { step: 'l0' }, else: { step: 'l1' } })
  })

  it('links past one with a single way left', () => {
    expect(chain('true')).toMatchObject({ entries: [{ first: { step: 'l0' } }], steps: [{ id: 'l0' }] })
    expect(chain('1 == 2')).toMatchObject({ entries: [{ first: { step: 'e' } }], steps: [{ id: 'e' }] })
  })

  it('keeps going around forever where the graph did', () => {
    const program = optimized([['k', 'triggerKey'], ['i', 'if', rows('true')], ['j', 'if', rows('true')]], ['k > i', 'i.r0 > j', 'j.r0 > i'])
    expect(runEntry(program, 0, { randoms: [0], app: '' })).toEqual(['start k', 'stopped'])
  })

  it('puts the plain value of a Switch in its cases', () => {
    const cases = ['1', '4', '$health'].map(text => ({ id: text, comparand: draft(text), matchCase: false }))
    const program = optimized([['k', 'triggerKey'], ['s', 'switch', { value: draft('2 * 2'), cases }], ['a', 'log'], ['b', 'log']], ['k > s', 's.1 > a', 's.4 > b'])
    expect(program).toMatchObject({ entries: [{ first: { step: 'b' } }], steps: [{ id: 'b' }] })
  })

  it('simplifies blocks', () => {
    const block = (match: string, ...texts: string[]) => {
      const condition = { kind: 'group', match, conditions: texts.map(emptyCondition) } as Condition
      const program = optimized([['k', 'triggerKey'], ['i', 'if', { branches: [{ id: 'r0', condition }] }], ['l', 'log'], ['e', 'log']], ['k > i', 'i.r0 > l', 'i.else > e'])
      const step = program.steps.find(({ id }) => id === 'i')
      return step ? (step.action as { branches: { condition: Condition }[] }).branches[0]!.condition : ids(program)
    }
    const line = { kind: 'formula', value: toValue('$health > 1', variables) }
    expect(block('all', 'true', '$health > 1')).toEqual(line)
    expect(block('any', '1 > 2', '$health > 1')).toEqual(line)
    expect(block('none', 'false', '$health > 1')).toEqual({ kind: 'group', match: 'none', conditions: [line] })
    expect([block('all', 'false', '$health > 1'), block('any', 'true'), block('none', 'true'), block('none', 'false')]).toEqual(['e', 'l', 'e', 'l'])
    // The first one can still be a mistake.
    expect(block('all', '1 / $health > 1', 'false')).toMatchObject({ conditions: [{}, {}] })
  })
})

describe('guards', () => {
  it('are shared by triggers behind the same condition', () => {
    const guards: Spec[] = [['i', 'if', inApp('a.exe')], ['j', 'if', inApp('A.exe')], ['h', 'if', rows('$health < 5')], ['g', 'if', rows('$health < 5')]]
    const { entries } = optimized([...guards, ...['a', 'b', 'c', 'd'].map((id, index): Spec => [id, 'triggerKey', { keys: `<F${index + 1}>` }])],
      ['i.r0 > a', 'i.r0 > b', 'h.r0 > c', 'g.r0 > d'])
    expect(entries[0]!.guard).toBe(entries[1]!.guard)
    expect(entries[2]!.guard).toBe(entries[3]!.guard)
    expect(entries[2]!.guard!.nodeIds).toEqual(['h', 'g'])
    expect(entries[0]!.guard).not.toBe(entries[2]!.guard)
  })

  it('share the value of a Switch', () => {
    const picks = { value: draft('$health + 1'), cases: [{ id: 'r0', comparand: draft('1'), matchCase: false }] }
    const { entries } = optimized([['s', 'switch', picks], ['t', 'switch', picks], ['a', 'triggerKey'], ['b', 'triggerKey', { keys: 'x' }]], ['s.r0 > a', 't.r0 > b'])
    expect(entries[0]!.guard).toBe(entries[1]!.guard)
    expect(entries[0]!.guard!.shared).toHaveLength(1)
  })

  it('don\'t check the apps of the space again', () => {
    const guarded = (guard: object, onlyIn: string[]) => optimized([['i', 'if', guard], ['k', 'triggerKey']], ['i.r0 > k'], { onlyIn: onlyIn.map(app) }).entries[0]!.guard
    expect(guarded(inApp('A.exe'), ['a.exe'])).toBeUndefined()
    expect(guarded(inApp('a.exe', 'b.exe'), ['a.exe'])).toBeUndefined()
    // It could be the other one.
    expect(guarded(inApp('a.exe'), ['a.exe', 'b.exe'])).toBeDefined()
    const both = { branches: [{ id: 'r0', condition: { kind: 'group', match: 'all', conditions: [inApp('a.exe').branches[0]!.condition, emptyCondition('$health > 1')] } }] }
    expect(guarded(both, ['a.exe'])!.condition).toEqual({ kind: 'formula', value: toValue('$health > 1', variables) })
  })

  it('go when they always hold, and take the trigger along when they never do', () => {
    const { entries } = optimized([['i', 'if', rows('true')], ['a', 'triggerKey'], ['b', 'triggerKey', { keys: 'x' }]], ['i.r0 > a', 'i.else > b'])
    expect(entries.map(({ trigger, guard }) => [trigger.id, guard])).toEqual([['a', undefined]])
  })
})

describe('what nothing uses', () => {
  it('goes', () => {
    const program = optimize(programOf([['k', 'triggerKey'], ['i', 'if', rows('false')], ['c', 'functionCall', { functionId: 'f' }], ['f', 'function'], ['w', 'setVariable', { parentId: 'f', variableId: 'v1', value: draft('1') }]],
      ['k > i', 'i.r0 > c.in', 'f.in > w', 'w > f.out']))
    expect(program).toMatchObject({ steps: [], functions: [], variables: [] })
  })

  it('keeps variables that are written, or that a script can use', () => {
    const names = (specs: Spec[]) => optimize(programOf([['k', 'triggerKey'], ...specs], specs.length ? [`k > ${specs[0]![0]}`] : [])).variables.map(({ name }) => name).join(' ')
    expect(names([])).toBe('')
    expect(names([['r', 'readFile', { path: draft('\'a\''), saveTo: 'v2' }]])).toBe('name')
    expect(names([['s', 'script', { code: 'vars.Health += 1' }]])).toBe('health')
    expect(names([['s', 'script', { code: 'vars.%"na" "me"% := 1' }]])).toBe('health name')
  })
})

describe('variables that nothing sets', () => {
  const run = (specs: Spec[], wires: string[]) => optimize(programOf([['k', 'triggerKey'], ...specs], wires))
  const check: Spec[] = [['i', 'if', rows('$health > 50')], ['a', 'wait', wait('$health * 2')], ['b', 'log']]
  const wires = ['k > i', 'i.r0 > a', 'i.else > b']

  it('count as their first value', () => {
    expect(run(check, wires)).toMatchObject({ entries: [{ first: { step: 'a' } }], steps: [{ id: 'a', action: { ms: { value: 200 } } }], variables: [] })
  })

  it('aren\'t those that something sets, saves to, or uses in a script', () => {
    const kept = (more: Spec) => ids(run([...check, more], [...wires, `a > ${more[0]}`]))
    expect(kept(['s', 'setVariable', { variableId: 'v1', value: draft('1') }])).toBe('a b i s')
    expect(kept(['s', 'script', { code: 'vars.health := 1' }])).toBe('a b i s')
    expect(kept(['s', 'script', { code: 'MsgBox(1)' }])).toBe('a s')
    const text = (more: Spec) => ids(run([['i', 'if', rows('$name == \'\'')], ['b', 'log'], more], ['k > i', 'i.r0 > b', `b > ${more[0]}`, 'i.else > b']))
    expect(text(['r', 'readFile', { path: draft('\'a\''), saveTo: 'v2' }])).toBe('b i r')
    expect(text(['r', 'readFile', { path: draft('\'a\'') }])).toBe('b r')
  })

  it('can be those that only a dead branch sets', () => {
    const { steps } = run([['d', 'if', rows('false')], ['s', 'setVariable', { variableId: 'v1', value: draft('1') }], ...check], ['k > d', 'd.r0 > s', 's > i', 'd.else > i', ...wires.slice(1)])
    expect(steps.map(({ id }) => id)).toEqual(['a'])
  })
})

it('leaves out End, also in a function', () => {
  const program = optimized([['k', 'triggerKey'], ['c', 'functionCall', { functionId: 'f' }], ['f', 'function'], ['l', 'log', { parentId: 'f' }], ['e', 'end', { parentId: 'f' }], ['m', 'log']],
    ['k > c.in', 'c.out > m', 'f.in > l', 'l > e'])
  expect(ids(program)).toBe('c:in l')
  expect(stepOf(program, 'l').next).toEqual({ out: undefined })
})

describe('waits', () => {
  it('are joined, with every node they came from', () => {
    const program = optimized([['k', 'triggerKey'], ['a', 'wait', wait('100')], ['b', 'wait', wait('2 * 100')], ['c', 'wait', wait('5')], ['l', 'log']], ['k > a', 'a > b', 'b > c', 'c > l'])
    expect(program.steps).toHaveLength(2)
    expect(stepOf(program, 'a')).toMatchObject({ nodeIds: ['a', 'b', 'c'], action: { ms: { value: 305 } }, next: { out: { step: 'l' } } })
  })

  it('stay when something else leads to the second one, or when the time can change', () => {
    const waits = (ms: string, wires: string[]) => ids(optimized([['k', 'triggerKey'], ['j', 'triggerKey', { keys: 'x' }], ['a', 'wait'], ['b', 'wait', wait(ms)]], ['k > a', 'a > b', ...wires]))
    expect(waits('5', [])).toBe('a')
    expect(waits('5', ['j > b'])).toBe('a b')
    expect(waits('random(1, 2)', [])).toBe('a b')
    expect(waits('$health', [])).toBe('a b')
    expect(waits('5', ['b > a'])).toBe('a')
  })
})

// Programs with every shape at once, from numbers that are the same each time.
function randomProgram(seed: number): Program | undefined {
  let state = seed + 1
  const number = (most: number) => {
    state = (state * 48271) % 2147483647
    return state % most
  }
  const pick = <Item>(items: readonly Item[]) => items[number(items.length)]!
  const NUMBERS = ['2 * 50', '$health', '$health - 30', 'random(0, 100)', '7 % 4', '10 / (5 - 5)', '100 / $health', '3']
  const CONDITIONS = ['$health > 2 * 20', '1 > 2', 'true', 'false || $health < 40', '$name contains \'A\'', 'random(0, 9) > 4', '\'a\' == \'A\'', 'true && $health > 0', '1 / $health > 1 && false']
  const makeCondition = (depth = 0): Condition => {
    const kind = number(depth > 1 ? 4 : 6)
    if (kind === 3) return { kind: 'activeWindow', windows: [app(pick(['a.exe', 'b.exe']))] }
    if (kind < 4) return emptyCondition(pick(CONDITIONS))
    return { kind: 'group', match: pick(['all', 'any', 'none']), conditions: Array.from({ length: 1 + number(3) }, () => makeCondition(depth + 1)) }
  }
  const make = (id: string): Spec => {
    switch (number(9)) {
      case 8: return [id, 'end']
      case 0: return [id, 'log', { message: draft(pick([`'${id}'`, `'${id} ' + 2 * 3`, `'${id} ' + ${pick(NUMBERS)}`])) }]
      case 1:
      case 2: return [id, 'wait', wait(pick(['5', '10 + 5', '20', '$health']))]
      case 3: return [id, 'setVariable', { variableId: 'v1', value: draft(pick(NUMBERS)) }]
      case 4: return [id, 'if', { branches: ['r0', 'r1'].map(row => ({ id: row, condition: makeCondition() })) }]
      case 5: return [id, 'switch', { value: draft(pick(NUMBERS)), cases: ['r0', 'r1'].map(row => ({ id: row, comparand: draft(pick(NUMBERS)), matchCase: false })) }]
      case 6: return [id, 'loop', { repeat: { kind: pick(['count', 'while']), count: draft(pick(['2', '1 + 2', '3'])), condition: makeCondition() } }]
      default: return [id, 'functionCall', { functionId: 'f' }]
    }
  }
  const outer = Array.from({ length: 12 }, (_, index) => make(`n${index}`))
  const inner = Array.from({ length: 4 }, (_, index) => make(`m${index}`)).filter(([, kind]) => kind !== 'functionCall')
    .map(([id, kind, change]): Spec => [id, kind, { ...change, parentId: 'f' }])
  const outputs = ([, kind]: Spec) => kind === 'if' || kind === 'switch' ? ['r0', 'r1', 'else'] : kind === 'loop' ? ['body', 'done'] : kind === 'end' ? [] : ['out']
  const wire = (nodes: Spec[], ends: string[]) => nodes.flatMap(node => outputs(node).filter(() => number(8)).map(output => `${node[0]}.${output} > ${pick([...nodes.map(([id]) => `${id}.in`), ...ends])}`))

  const specs: Spec[] = [['g', 'if', { branches: [{ id: 'r0', condition: makeCondition() }] }], ['h', 'switch', { value: draft('$health'), cases: [{ id: 'r0', comparand: draft('100'), matchCase: false }] }],
    ['k0', 'triggerKey', { keys: 'a' }], ['k1', 'triggerKey', { keys: 'b' }], ['k2', 'triggerKey', { keys: 'c' }], ...outer, ['f', 'function'], ...inner]
  const wires = ['g.r0 > k0', 'g.else > k1', 'h.r0 > k2', 'k0 > n0', 'k1 > n1', 'k2 > n2',
    ...(inner.length ? [`f.in > ${inner[0]![0]}`] : ['f.in > f.out']), ...wire(outer, []), ...wire(inner, ['f.out'])]
  try {
    return programOf(specs, wires, number(2) ? { onlyIn: [app('a.exe')] } : {})
  } catch {
    // A mistake that the analyzer finds, such as a branch without a number.
  }
}

it('does the same as before', () => {
  let count = 0
  let changed = 0
  for (let seed = 0; seed < 1500; seed++) {
    const before = randomProgram(seed)
    if (!before) continue
    const copy = JSON.stringify(before)
    const after = optimize(before)
    expect(JSON.stringify(before)).toBe(copy)
    if (after.steps.length < before.steps.length) changed++
    before.entries.forEach(({ trigger }, index) => {
      const same = after.entries.findIndex(entry => entry.trigger.id === trigger.id)
      for (const world of [{ randoms: [0.1, 0.9, 0.4], app: 'a.exe' }, { randoms: [0.7, 0.2], app: 'b.exe' }]) {
        // One that is stopped has done less when it has more steps.
        const old = runEntry(before, index, world)
        const now = same < 0 ? [] : runEntry(after, same, { ...world, most: 3000 })
        if (old.at(-1) === 'stopped') expect(now.slice(0, old.length - 1), `seed ${seed}, ${trigger.id}`).toEqual(old.slice(0, -1))
        else expect(now, `seed ${seed}, ${trigger.id}`).toEqual(old)
        count++
      }
    })
  }
  console.log(`compared ${count} flows, ${changed} programs got smaller`)
  expect(changed).toBeGreaterThan(100)
  // It takes over 5 seconds on GitHub's computers, which is the usual limit.
}, 60_000)
