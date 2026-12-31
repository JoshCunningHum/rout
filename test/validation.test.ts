import { describe, expect, it } from 'vitest'
import { fieldProblem, nodeProblems, variableProblems } from '~/lib/nodes/validation'
import { createNode, definitionOf, NODE_KINDS } from '~/lib/nodes/registry'
import { draft, emptyCondition } from '~/lib/nodes/values'
import { emptyValue } from '~/lib/nodes/variables'
import type { CanvasNode, NodeKind, ValueType, Variable } from '~/types/space'

const variable = (name: string, type: ValueType, initial = emptyValue(type)): Variable => ({ id: name, name, type, initial })
const variables = [variable('variable1', 'text'), variable('health', 'number'), variable('pos', 'position'), variable('my var', 'position')]

const make = (kind: NodeKind, values: object) => ({ ...createNode(kind, { x: 0, y: 0 }), ...values }) as CanvasNode

function problem(kind: NodeKind, path: string, value: unknown, others: object = {}) {
  const field = definitionOf(kind).fields.find(field => field.path === path)!
  return fieldProblem(make(kind, { ...others, [path]: value }), field, variables)
}

describe('fields', () => {
  it('find image needs something to find', () => {
    expect(nodeProblems(make('detectImage', {}), variables)).toEqual(['Draw what to find on a screenshot'])
    const target = { left: 0, top: 0, right: 5, bottom: 5 }
    expect(nodeProblems(make('detectImage', { screenshotId: 'a', target }), variables)).toEqual([])
  })

  it.each(NODE_KINDS.filter(kind => kind !== 'detectImage'))('a new %s has no mistakes', (kind) => {
    expect(nodeProblems(createNode(kind, { x: 0, y: 0 }), variables)).toEqual([])
  })

  it.each<[NodeKind, string, unknown, string, object?]>([
    ['click', 'at', draft('$variable1'), 'This gives text, not a position'],
    ['click', 'count', draft('0'), 'Use 1 or more'],
    ['click', 'count', draft('$variable1'), 'This gives text, not a number'],
    ['detectImage', 'region', draft('$pos'), 'This gives a position, not a region'],
    ['detectImage', 'tolerance', draft('200'), 'Use 100 or less'],
    ['detectPixel', 'color', draft('5'), 'This gives a number, not a color'],
    ['typeText', 'text', draft('5'), 'This gives a number, not text'],
    ['openProgram', 'path', draft('5'), 'This gives a number, not text'],
    ['openProgram', 'workingDir', draft('5'), 'This gives a number, not text'],
    ['runCommand', 'command', draft('$pos'), 'This gives a position, not text'],
    ['setVariable', 'value', draft('\'a\''), 'This gives text, not a number', { variableId: 'health' }],
    ['log', 'message', draft('$nothing'), 'There is no variable $nothing'],
    ['detectImage', 'savePositionTo', 'variable1', 'This needs a variable that holds a position, but $variable1 holds text'],
    ['detectImage', 'savePositionTo', 'gone', 'This variable was deleted'],
    ['detectImage', 'savePositionTo', 'my var', 'Rename $my var, so formulas can use it'],
    ['wait', 'ms', draft('-1'), 'Use 0 or more'],
    ['detectImage', 'waitTimeoutMS', 1.5, 'Use a whole number'],
    ['detectImage', 'waitTimeoutMS', -2, 'Use -1 or more']
  ])('%s: %s', (kind, path, value, message, others) => expect(problem(kind, path, value, others)).toBe(message))

  it('accepts what fits', () => {
    expect(problem('click', 'at', draft('$pos + position(5, 5)'))).toBeUndefined()
    expect(problem('click', 'count', draft('$health * -1'))).toBeUndefined()
    expect(problem('log', 'message', draft('$pos'))).toBeUndefined()
    expect(problem('detectImage', 'savePositionTo', 'pos')).toBeUndefined()
    expect(problem('detectText', 'text', { kind: 'literal', type: 'text', value: 'HP: \\d+' })).toBeUndefined()
  })

  it('checks every argument', () => {
    expect(problem('openProgram', 'args', [draft('\'--windowed\''), draft('$variable1')])).toBeUndefined()
    expect(problem('openProgram', 'args', [draft('\'--windowed\''), draft('5')])).toBe('This gives a number, not text')
  })

  it('checks patterns for windows, and nothing else about them', () => {
    const match = (compare: string, text: string) => ({ compare, text, matchCase: false })
    expect(problem('focusWindow', 'find', [{ title: match('contains', '(') }, {}])).toBeUndefined()
    expect(problem('focusWindow', 'find', [{ title: match('contains', 'a') }, { exe: match('regex', '(') }])).toBeTruthy()
    expect(problem('focusScreen', 'screen', 'DELL U2720Q')).toBeUndefined()
  })

  it('checks patterns, and the shape of the rest', () => {
    expect(problem('detectText', 'text', { kind: 'literal', type: 'text', value: '(' })).toBeTruthy()
    expect(problem('click', 'mode', 'sideways')).toBeTruthy()
    expect(problem('click', 'modifiers', ['ctrl', 'x'])).toBeTruthy()
    expect(problem('detectText', 'matchCase', 'yes')).toBeTruthy()
    expect(problem('goTo', 'target', { nodeId: 5 })).toBeTruthy()
  })
})

describe('branches and cases', () => {
  it('names the row', () => {
    expect(nodeProblems(make('if', {
      branches: [{ id: 'a', condition: emptyCondition('$health < 5') }, { id: 'b', condition: emptyCondition('$health') }]
    }), variables)).toEqual(['Condition 2: This gives a number, not true or false. Compare it with something, such as == 1'])
  })

  it('compares a case with the value of the Switch', () => {
    const cases = (value: string, operator: string, comparand: string) =>
      nodeProblems(make('switch', { value: draft(value), cases: [{ id: 'a', operator, comparand: draft(comparand), matchCase: false }] }), variables)
    expect(cases('$health', '==', '5')).toEqual([])
    expect(cases('$health', '==', '\'a\'')).toEqual(['Case 1: This gives text, not a number'])
    expect(cases('$variable1', 'contains', '5')).toEqual(['Case 1: This gives a number, not text'])
    expect(cases('$health', 'contains', '\'a\'')).toEqual(['Case 1: "contains" needs text, but the value of this Switch is a number'])
  })

  it('leaves out fields that don\'t show', () => {
    const range = draft('5')
    expect(nodeProblems(make('triggerMouse', { where: 'anywhere', range }), variables)).toEqual([])
    expect(nodeProblems(make('triggerMouse', { where: 'inside', range }), variables)).toEqual(['Area: This gives a number, not a region'])
  })
})

describe('variables', () => {
  it('needs a name that formulas can use, once', () => {
    const name = (name: string) => variableProblems({ ...variable('x', 'text'), name }, variables).name
    expect(name('low_hp2')).toBeUndefined()
    expect(name('2low')).toMatch('Use letters')
    expect(name('')).toMatch('Use letters')
    expect(name('health')).toBe('Another variable has this name')
  })

  it('starts with a value of its type', () => {
    const types: ValueType[] = ['text', 'number', 'boolean', 'position', 'region', 'color', 'list']
    for (const type of types) expect(variableProblems(variable('x', type), []).initial).toBeUndefined()
    expect(variableProblems(variable('x', 'color', 'red'), []).initial).toBe('A color looks like #ff8800')
    expect(variableProblems(variable('x', 'number', 'a'), []).initial).toBe('This needs a number')
    expect(variableProblems(variable('x', 'position', { left: 1 } as never), []).initial).toBe('This needs numbers')
  })
})

describe('outputs', () => {
  it('says which ones mean it worked', () => {
    const tones = (kind: NodeKind) => definitionOf(kind).outputs(createNode(kind, { x: 0, y: 0 })).map(output => output.tone)
    expect(tones('detectImage')).toEqual(['success', 'failure'])
    expect(tones('runCommand')).toEqual(['success', 'failure'])
    expect(tones('if')).toEqual([undefined, undefined])
    expect(tones('click')).toEqual([undefined])
  })
})
