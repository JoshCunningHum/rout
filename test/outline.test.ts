import { describe, expect, it } from 'vitest'
import { analyze } from '~/lib/analyzer/analyze'
import { optimize } from '~/lib/analyzer/optimize'
import { outlineOf, writtenValue, type OutlineWay } from '~/lib/analyzer/outline'
import { toValue } from '~/lib/analyzer/values'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { createNode } from '~/lib/nodes/registry'
import { draft, emptyCondition } from '~/lib/nodes/values'
import { emptyGraph } from '~/lib/spaces/store'
import type { CanvasNode, NodeKind, Variable } from '~/types/space'

const variables: Variable[] = [
  { id: 'v1', name: 'health', type: 'number', initial: 100 },
  { id: 'v2', name: 'items', type: 'list', initial: [] },
  { id: 'v3', name: 'spot', type: 'position', initial: { x: 0, y: 0, origin: { kind: 'desktop' } } }
]
const nameOf = (id: string) => variables.find(variable => variable.id === id)?.name

describe('formulas as text', () => {
  it.each([
    '1 + 2 * 3', '(1 + 2) * 3', '1 - (2 - 3)', '1 - 2 - 3', '-(1 + 2)', '!($health < 3 && true)', '($health > 1) == true',
    '$items[1 + 2]', '($items)[0]', '\'it"s\' + "it\'s"', 'slice(\'abc\', 1)', '$spot + [1, 2] / 2', 'length({1, \'a\'})', 'position(1, 2, \'main\')',
    '$spot + [...$spot]', '{1, ...$items, ...($spot + [1, 2])}',
    '\'abc\' contains \'b\' || $health >= 2'
  ])('%s means the same', (text) => {
    const value = toValue(text, variables)
    expect(toValue(writtenValue(value, nameOf), variables)).toEqual(value)
  })

  it('has only the brackets it needs', () => {
    expect(writtenValue(toValue('((1) + (2 * 3))', variables), nameOf)).toBe('1 + 2 * 3')
  })
})

type Spec = [id: string, kind: NodeKind, change?: object]

function blocksOf(specs: Spec[], wires: string[], optimized = false) {
  const nodes = specs.map(([id, kind, change], index) => ({ ...createNode(kind, { x: 0, y: index }), ...(kind === 'triggerKey' && { keys: '<F5>' }), ...change, id }) as CanvasNode)
  const edges = wires.map((wire) => {
    const [[source, sourceHandle = 'out'], [target, targetHandle = 'in']] = wire.split(' > ').map(end => end.split('.')) as [string[], string[]]
    return { id: wire, source: source!, sourceHandle, target: target!, targetHandle }
  })
  const editor = useSpaceEditor({ ...emptyGraph(), variables, nodes, edges }, { save: async () => {} })
  const { program, problems } = analyze(editor.toGraph())
  if (!program) throw new Error(problems.map(({ message }) => message).join())
  return outlineOf(optimized ? optimize(program) : program, editor.nodes, editor.summaryContext)
}

const formulas = (...args: Parameters<typeof blocksOf>) => blocksOf(...args).flatMap(({ lines }) => lines).flatMap(line => [
  ...(line.isFormula && line.text ? [line.text] : []),
  ...line.ways.filter(({ isFormula }) => isFormula).map(({ label }) => label)
])

function outline(...args: Parameters<typeof blocksOf>) {
  const ways = (all: OutlineWay[]) => all.map(({ label, to }) => ` [${label && `${label} `}→ ${to}]`).join('')
  return blocksOf(...args).flatMap(block => [
    `${block.title} ${block.text}${block.condition && ` when ${block.condition}`}${ways(block.ways)}`,
    ...block.lines.map(({ number, title, text, ways: all }) => `${number}. ${title} ${text}`.trimEnd() + ways(all))
  ])
}

const wait = (ms: string) => ({ ms: draft(ms) })
const when = (text: string, label?: string) => ({ branches: [{ id: 'a', label, condition: emptyCondition(text) }] })

describe('the outline', () => {
  it('numbers the lines, and points to the ones that don\'t follow', () => {
    const specs: Spec[] = [['k', 'triggerKey'], ['w', 'wait', wait('2 * 500')], ['i', 'if', when('$health < 30')], ['l', 'log', { message: draft('\'low\'') }], ['e', 'end']]
    const wires = ['k > w', 'w > i', 'i.a > l', 'l > w', 'i.else > e']
    expect(outline(specs, wires)).toEqual(['Key trigger <F5>', '1. Wait 2 * 500 ms', '2. If [$health < 30 → 3] [else → 4]', '3. Log \'low\' [→ 1]', '4. End'])
    // Nothing sets $health, so it's never below 30.
    expect(outline(specs, wires, true)).toEqual(['Key trigger <F5>', '1. Wait 1000 ms [→ end]'])
  })

  it('shows what a trigger needs, and flows that share steps', () => {
    expect(outline([['i', 'if', when('$health < 30')], ['a', 'triggerKey'], ['b', 'triggerKey', { keys: 'x' }], ['w', 'wait', wait('5')], ['v', 'wait', wait('6')]],
      ['i.a > a', 'i.else > b', 'a > w', 'w > v', 'b > v'])).toEqual([
      'Key trigger <F5> when $health < 30', '1. Wait 5 ms', 'Key trigger x when !($health < 30) [→ 2]', 'Shared by <F5>, x', '2. Wait 6 ms [→ end]'
    ])
  })

  it('lists shared steps once, under every trigger that gets to them', () => {
    const triggers = ['a', 'b', 'c'].map((id): Spec => [id, 'triggerKey', { keys: id }])
    const waits = ['1', '2', '3', '4', '5'].map((ms): Spec => [`w${ms}`, 'wait', wait(ms)])
    expect(outline([...triggers, ...waits], ['a > w1', 'b > w2', 'w1 > w3', 'w2 > w3', 'w3 > w4', 'c > w4', 'w4 > w5', 'w5 > w4'])).toEqual([
      'Key trigger a', '1. Wait 1 ms [→ 3]', 'Key trigger b', '2. Wait 2 ms', 'Key trigger c [→ 4]',
      'Shared by a, b', '3. Wait 3 ms', 'Shared by a, b, c', '4. Wait 4 ms', '5. Wait 5 ms [→ 4]'
    ])
  })

  it('writes out the value of a Switch, and uses the names of branches', () => {
    const cases = [{ id: 'a', comparand: draft('1'), matchCase: false }, { id: 'b', label: 'Two', comparand: draft('2'), matchCase: false }]
    expect(outline([['k', 'triggerKey'], ['s', 'switch', { value: draft('$health + 1'), cases }]], ['k > s'])[1])
      .toBe('1. Switch [$health + 1 == 1 → end] [Two → end] [else → end]')
  })

  it('knows what is a formula, and what only looks like one', () => {
    expect(formulas([['k', 'triggerKey'], ['w', 'wait', wait('5')], ['i', 'if', when('$health < 3', 'Don\'t')], ['j', 'if', when('$health < 4')], ['p', 'pressKeys', { keys: '<C-s>' }]],
      ['k > w', 'w > i', 'i.a > j', 'j.a > p'])).toEqual(['5 ms', '$health < 4'])
  })

  it('has functions with their own lines', () => {
    const points = [{ id: 'in', label: 'in', direction: 'in', offset: 50 }, { id: 'out', label: 'healed', direction: 'out', offset: 50 }]
    expect(outline([['k', 'triggerKey'], ['c', 'functionCall', { functionId: 'f' }], ['w', 'triggerKey', { keys: 'x', waitTimeoutMS: 2000 }], ['f', 'function', { label: 'Heal', points }], ['p', 'pressKeys', { keys: 'h', parentId: 'f' }]],
      ['k > c.in', 'c.out > w', 'f.in > p', 'p > f.out'])).toEqual([
      'Key trigger <F5>', '1. Heal', '2. Key trigger x, up to 2000 ms [→ end]', 'Heal ', '3. Press keys h [→ leave by healed]'
    ])
  })

  it('names every way out of a loop', () => {
    expect(outline([['k', 'triggerKey'], ['n', 'loop'], ['w', 'wait', wait('5')]], ['k > n', 'n.body > w', 'w > n'])).toEqual([
      'Key trigger <F5>', '1. Loop 5 times [Body → 2] [Done → end]', '2. Wait 5 ms [→ 1]'
    ])
  })
})
