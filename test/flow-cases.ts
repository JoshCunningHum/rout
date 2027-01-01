import { analyze } from '~/lib/analyzer/analyze'
import type { Program } from '~/lib/analyzer/program'
import { createNode } from '~/lib/nodes/registry'
import { draft, emptyCondition } from '~/lib/nodes/values'
import { emptyGraph } from '~/lib/spaces/store'
import type { CanvasNode, GraphEdge, NodeKind, SpaceGraph } from '~/types/space'

// Small flows with what they log. The interpreter in run-program.ts runs them here, and the self-test runs
// the same ones in AHK.

export type Spec = [id: string, kind: NodeKind, change?: object]

export const log = (id: string, text = `'${id}'`): Spec => [id, 'log', { message: draft(text) }]
export const rows = (...texts: string[]) => ({ branches: texts.map((text, index) => ({ id: `r${index}`, condition: emptyCondition(text) })) })
const times = (count: string) => ({ repeat: { kind: 'count', count: draft(count), condition: emptyCondition() } })
const during = (text: string) => ({ repeat: { kind: 'while', count: draft('1'), condition: emptyCondition(text) } })
const point = (id: string, direction: 'in' | 'out') => ({ id, label: id, direction, offset: 50 })
const add = (id: string): Spec => [id, 'setVariable', { variableId: 'n', value: draft('$n + 1') }]

export const N = { id: 'n', name: 'n', type: 'number' as const, initial: 0 }

export function programOf(specs: Spec[], wires: string[], rest: Partial<SpaceGraph> = {}): Program {
  const nodes = specs.map(([id, kind, change], index) => ({ ...createNode(kind, { x: 0, y: index }), ...change, id }) as CanvasNode)
  const edges = wires.map((wire): GraphEdge => {
    const [[source, sourceHandle = 'out'], [target, targetHandle = 'in']] = wire.split(' > ').map(end => end.split('.')) as [string[], string[]]
    return { id: wire, source: source!, sourceHandle, target: target!, targetHandle }
  })
  const { program, problems } = analyze({ ...emptyGraph(), variables: [N], nodes, edges, ...rest })
  if (!program) throw new Error(problems.map(({ message }) => message).join())
  return program
}

export interface FlowCase {
  name: string
  specs: Spec[]
  wires: string[]
  logs: string
  endsWithMistake?: boolean
}

// A function with a parameter of each of these, as `$name`.
const withParameters = (id: string, parameters: Record<string, number | string>): Spec => [id, 'function', {
  points: [point('in', 'in'), point('out', 'out')],
  parameters: Object.entries(parameters).map(([name, initial]) => ({ id: `${id}.${name}`, name, type: typeof initial === 'string' ? 'text' : 'number', initial }))
}]
const call = (id: string, functionId: string, values: Record<string, string> = {}, rest = {}): Spec =>
  [id, 'functionCall', { functionId, values: Object.fromEntries(Object.entries(values).map(([name, text]) => [`${functionId}.${name}`, draft(text)])), ...rest }]
const logIn = (id: string, parentId: string, text: string): Spec => [id, 'log', { message: draft(text), parentId }]

const key: Spec = ['k', 'triggerKey', { keys: '<F24>' }]

export const FLOW_CASES: FlowCase[] = [
  { name: 'one after another', specs: [key, log('a'), log('b')], wires: ['k > a', 'a > b'], logs: 'a b' },
  {
    name: 'an If takes the first that holds',
    specs: [key, ['i', 'if', rows('$n > 0', '$n == 0', 'true')], log('a'), log('b'), log('c')],
    wires: ['k > i', 'i.r0 > a', 'i.r1 > b', 'i.r2 > c'], logs: 'b'
  },
  {
    name: 'a Switch works out its value once',
    specs: [
      key,
      ['w', 'switch', { value: draft('$n + 2'), cases: ['1', '2', '3'].map(text => ({ id: `c${text}`, comparand: draft(text), matchCase: false })) }],
      log('a'), log('b'), log('c')
    ],
    wires: ['k > w', 'w.c1 > a', 'w.c2 > b', 'w.c3 > c'], logs: 'b'
  },
  {
    name: 'a loop in a loop starts fresh each time',
    specs: [key, ['x', 'loop', times('2')], ['y', 'loop', times('$n + 2')], log('a'), log('b'), log('c')],
    wires: ['k > x', 'x.body > y', 'y.body > a', 'a > y', 'y.done > b', 'b > x', 'x.done > c'], logs: 'a a b a a b c'
  },
  {
    name: 'a loop works out its count once',
    specs: [key, ['x', 'loop', times('$n + 2')], add('p'), log('a', '$n'), log('b')],
    wires: ['k > x', 'x.body > p', 'p > a', 'a > x', 'x.done > b'], logs: '1 2 b'
  },
  {
    name: 'a loop goes on while its condition holds',
    specs: [key, ['x', 'loop', during('$n < 3')], add('p'), log('a', '$n'), log('b')],
    wires: ['k > x', 'x.body > p', 'p > a', 'a > x', 'x.done > b'], logs: '1 2 3 b'
  },
  {
    name: 'leaving a loop early and coming back starts it again',
    specs: [key, ['x', 'loop', times('2')], add('p'), log('a', '$n'), ['i', 'if', rows('$n == 1')], log('b')],
    wires: ['k > x', 'x.body > p', 'p > a', 'a > i', 'i.r0 > x', 'i.else > b'], logs: '1 2 b'
  },
  {
    name: 'a loop without turns',
    specs: [key, ['x', 'loop', times('$n')], log('a'), log('b')],
    wires: ['k > x', 'x.body > a', 'a > x', 'x.done > b'], logs: 'b'
  },
  {
    name: 'a function goes back to where it was called',
    specs: [
      key, ['f', 'function', { points: [point('in', 'in'), point('o1', 'out'), point('o2', 'out')] }],
      ['i', 'if', { ...rows('$n == 0'), parentId: 'f' }], ['p', 'setVariable', { variableId: 'n', value: draft('$n + 1'), parentId: 'f' }],
      ['c1', 'functionCall', { functionId: 'f' }], ['c2', 'functionCall', { functionId: 'f' }], log('a'), log('b'), log('c')
    ],
    wires: ['k > c1', 'f.in > i', 'i.r0 > p', 'p > f.o1', 'i.else > f.o2', 'c1.o1 > a', 'c1.o2 > c', 'a > c2', 'c2.o2 > b', 'c2.o1 > c'], logs: 'a b'
  },
  {
    name: 'each call gives its own values, or none for the starting ones',
    specs: [key, withParameters('f', { text: 'start', number: 7 }), logIn('a', 'f', '$text + $number'), call('c1', 'f', { text: '\'x\'', number: '$n + 1' }), call('c2', 'f', { text: '\'y\'' }), call('c3', 'f')],
    wires: ['k > c1', 'f.in > a', 'a > f.out', 'c1 > c2', 'c2 > c3'], logs: 'x1 y7 start7'
  },
  {
    name: 'a function gives its parameter on, and still has its own after that',
    specs: [
      key, withParameters('f', { value: 0 }), withParameters('g', { value: 0 }), call('inner', 'g', { value: '$value * 10' }, { parentId: 'f' }),
      logIn('a', 'f', '$value'), logIn('b', 'g', '$value'), call('c1', 'f', { value: '$n + 1' }), call('c2', 'f', { value: '2' })
    ],
    wires: ['k > c1', 'f.in > inner', 'inner > a', 'a > f.out', 'g.in > b', 'b > g.out', 'c1 > c2'], logs: '10 1 20 2'
  },
  {
    name: 'a parameter that is the same in every call',
    specs: [
      key, withParameters('f', { value: 0 }), withParameters('g', { value: 0 }), call('inner', 'g', { value: '$value' }, { parentId: 'f' }),
      logIn('b', 'g', '$value'), call('c1', 'f', { value: '3' }), call('c2', 'f', { value: '3' })
    ],
    wires: ['k > c1', 'f.in > inner', 'inner > f.out', 'g.in > b', 'b > g.out', 'c1 > c2'], logs: '3 3'
  },
  {
    name: 'a trigger in a function has the starting values',
    specs: [
      ['k', 'triggerKey', { keys: '<F24>', parentId: 'f' }], ['i', 'if', { ...rows('$value == 5'), parentId: 'f' }], withParameters('f', { value: 5 }), logIn('a', 'f', '$value'),
      ['j', 'triggerKey', { keys: '<F23>' }], call('c1', 'f', { value: '6' })
    ],
    wires: ['i.r0 > k', 'k > a', 'f.in > a', 'a > f.out', 'j > c1'], logs: '5'
  },
  {
    name: 'a mistake ends the flow',
    specs: [key, log('a'), log('b', '1 / $n'), log('c')],
    wires: ['k > a', 'a > b', 'b > c'], logs: 'a', endsWithMistake: true
  }
]
