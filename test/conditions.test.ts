import { describe, expect, it, vi } from 'vitest'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { applyEdit } from '~/lib/details'
import { canConvert, canSplit, converted, newBlockIn, splitIntoBlocks, unwrapped, withAnother, withPlainCases, type ConditionGroup } from '~/lib/nodes/conditions'
import { createNode, nodeOutputs } from '~/lib/nodes/registry'
import { nodeProblems } from '~/lib/nodes/validation'
import { conditionText, draft, emptyCondition } from '~/lib/nodes/values'
import { emptyGraph } from '~/lib/spaces/store'
import type { Condition, IfNode, SwitchNode, Variable } from '~/types/space'

const line = emptyCondition
const active: Condition = { kind: 'activeWindow', windows: [{ exe: { compare: 'equals', text: 'game.exe', matchCase: false } }] }

// `all(a, any(b, c))`
function outline(condition: Condition): string {
  if (condition.kind === 'group') return `${condition.match}(${condition.conditions.map(outline).join(', ')})`
  return condition.kind === 'activeWindow' ? 'window' : conditionText(condition)
}

const at = { x: 1, y: 2 }
const makeIf = (...conditions: Condition[]): IfNode => ({
  ...createNode('if', at) as IfNode, label: 'Check', parentId: 'g', enabled: false,
  branches: conditions.map((condition, index) => ({ id: `b${index}`, condition, ...(index === 0 && { label: 'First' }) }))
})
const makeSwitch = (value: string, ...cases: string[]): SwitchNode => ({
  ...createNode('switch', at) as SwitchNode,
  value: draft(value),
  cases: cases.map((text, index) => ({ id: `c${index}`, comparand: draft(text), matchCase: index === 1 }))
})

describe('splitting a line into blocks', () => {
  it.each([
    ['$a && $b', 'all($a, $b)'],
    ['$a && $b && $c', 'all($a, $b, $c)'],
    ['$a && ($b && $c)', 'all($a, $b, $c)'],
    ['$a || $b && $c', 'any($a, all($b, $c))'],
    ['($a || $b) && $c', 'all(any($a, $b), $c)'],
    ['(($hp < 60) && ($mode == 2 || $x))', 'all($hp < 60, any($mode == 2, $x))'],
    ['!($a || $b)', 'none($a, $b)'],
    ['!($a && $b)', 'none(all($a, $b))'],
    ['$a && !($b || $c)', 'all($a, none($b, $c))'],
    ['!$a && !($b contains \'x\')', 'all(!$a, !($b contains \'x\'))'],
    // What is typed stays as it is, also with an operator inside text.
    ['$a   ==  \'x && y\' && $b', 'all($a   ==  \'x && y\', $b)'],
    ['($a) == ($b) || $c', 'any(($a) == ($b), $c)']
  ])('%s', (text, expected) => {
    expect(canSplit(text)).toBe(true)
    expect(outline(splitIntoBlocks(text))).toBe(expected)
  })

  it.each(['$a', '!$a', '$a < 5', '!($a contains \'x\')', '$a == \'x && y\'', '$a &&', ''])('leaves %s alone', text => expect(canSplit(text)).toBe(false))
})

describe('changing blocks', () => {
  it('puts conditions next to each other', () => {
    expect(outline(withAnother(line('$a'), line()))).toBe('all($a, )')
    expect(outline(withAnother(line(), active))).toBe('window')
    expect(outline(withAnother(splitIntoBlocks('$a || $b'), newBlockIn('any')))).toBe('any($a, $b, all())')
  })

  it('only unwraps what means the same', () => {
    const group = (match: ConditionGroup['match'], ...conditions: Condition[]) => unwrapped({ kind: 'group', match, conditions })
    expect(group('any', line('$a'))).toEqual(line('$a'))
    expect(group('none', line('$a'))).toBeUndefined()
    expect(group('all', line('$a'), line('$b'))).toBeUndefined()
  })
})

describe('mistakes inside blocks', () => {
  const variables: Variable[] = [{ id: 'hp', name: 'hp', type: 'number', initial: 0 }]

  it('are found however deep they are', () => {
    expect(nodeProblems(makeIf(line('$hp < 5'), splitIntoBlocks('$hp < 5 && ($hp > 1 || $gone)')), variables))
      .toEqual(['Condition 2: There is no variable $gone'])
    const broken: Condition = { kind: 'activeWindow', windows: [{ title: { compare: 'regex', text: '(', matchCase: false } }] }
    expect(nodeProblems(makeIf({ kind: 'group', match: 'none', conditions: [broken] }), variables)).toHaveLength(1)
  })
})

describe('converting', () => {
  const lines = (node: SwitchNode) => [node.value, ...node.cases.map(({ comparand }) => comparand)].map(value => value.kind === 'draft' && value.text)

  it('turns a Switch into an If and back, without losing anything', () => {
    const node = makeSwitch('$a || $b', 'true', '\'x\'', '', '5 +')
    const asIf = converted(node) as IfNode
    expect(asIf.branches.map(({ condition }) => conditionText(condition)).slice(0, 2)).toEqual(['($a || $b) == true', '($a || $b) == \'x\''])
    expect(converted(asIf)).toEqual(node)
  })

  it('finds the value every branch compares', () => {
    const node = converted(makeIf(line('$mode == 1'), line('($mode) == 5 + 1'), line())) as SwitchNode
    expect(lines(node)).toEqual(['$mode', '1', '5 + 1', ''])
    expect(node).toMatchObject({ label: 'Check', parentId: 'g', enabled: false, position: at })
  })

  it('uses true for anything else, with each condition as one line', () => {
    const node = makeIf(line('$a < 1 && $b'), splitIntoBlocks('$a || ($b || $c) && !($d || $e)'), line('$half =='))
    const asSwitch = converted(node) as SwitchNode
    expect(lines(asSwitch)).toEqual(['true', '$a < 1 && $b', '$a || (($b || $c) && !($d || $e))', '$half =='])
    expect(nodeOutputs(asSwitch).map(({ label }) => label)).toEqual(['First', '$a || (($b || $c) && !($d || $e))', '$half ==', 'Default'])
    const back = converted(asSwitch) as IfNode
    expect(back.branches.map(({ condition }) => conditionText(condition))).toEqual(lines(asSwitch).slice(1))
    expect(outline(splitIntoBlocks('$a || (($b || $c) && !($d || $e))'))).toBe(outline(node.branches[1]!.condition))
  })

  it('needs conditions that can be typed', () => {
    expect(canConvert(makeIf(line('$a'), active))).toBe(false)
    expect(canConvert(makeIf({ kind: 'group', match: 'all', conditions: [line('$a'), line()] }))).toBe(false)
    expect(converted(makeIf(active))).toBeUndefined()
  })

  it('opens older cases, which could have operators and conditions', () => {
    const open = (value: string, ...cases: object[]) => withPlainCases({
      ...makeSwitch(value), cases: cases.map((item, index) => ({ id: `c${index}`, matchCase: false, ...item }))
    } as unknown as SwitchNode)
    const whole = (condition: Condition) => ({ operator: '==', comparand: { kind: 'condition', condition } })

    const plain = open('$a', { operator: '==', comparand: draft('1') }) as SwitchNode
    expect(plain.cases).toEqual([{ id: 'c0', comparand: draft('1'), matchCase: false }])
    expect(withPlainCases(plain)).toBe(plain)
    expect(lines(open('$class', whole(line('$class == \'explorer\''))) as SwitchNode)).toEqual(['$class', '\'explorer\''])
    expect(lines(open('$a', { operator: '<', comparand: draft('5') }, { operator: '==', comparand: draft('6') }) as SwitchNode)).toEqual(['true', '$a < 5', '$a == 6'])
    expect(open('true', whole(active))).toMatchObject({ kind: 'if', branches: [{ id: 'c0', condition: active }] })
  })

  it('keeps the wires, and is one step to undo', () => {
    const editor = useSpaceEditor(emptyGraph(), { save: vi.fn() })
    const id = editor.add('if', at)
    const next = editor.add('click', at)
    const branch = (editor.nodes.get(id) as IfNode).branches[0]!.id
    editor.connect({ source: id, sourceHandle: branch, target: next, targetHandle: 'in' })
    editor.connect({ source: id, sourceHandle: 'else', target: next, targetHandle: 'in' })
    const before = editor.toGraph()
    applyEdit(editor, { type: 'convert', id })
    expect(editor.nodes.get(id)?.kind).toBe('switch')
    expect(editor.edges.size).toBe(2)
    editor.undo()
    expect(editor.toGraph()).toEqual(before)
  })
})
