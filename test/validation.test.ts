import { describe, expect, it } from 'vitest'
import { setPath } from '~/lib/editor/paths'
import { fieldProblem, nodeProblems, variableProblems } from '~/lib/nodes/validation'
import { newSchedule, scheduleText } from '~/lib/nodes/schedule'
import { allFields, createNode, definitionOf, NODE_KINDS } from '~/lib/nodes/registry'
import { draft, emptyCondition } from '~/lib/nodes/values'
import { emptyValue } from '~/lib/nodes/variables'
import type { CanvasNode, NodeKind, ValueType, Variable } from '~/types/space'

const variable = (name: string, type: ValueType, initial = emptyValue(type)): Variable => ({ id: name, name, type, initial })
const variables = [variable('variable1', 'text'), variable('health', 'number'), variable('pos', 'position'), variable('my var', 'position')]

const make = (kind: NodeKind, values: object) => ({ ...createNode(kind, { x: 0, y: 0 }), ...values }) as CanvasNode

function problem(kind: NodeKind, path: string, value: unknown, others: object = {}) {
  const node = setPath(make(kind, others), path, value)
  return fieldProblem(node, allFields(node).find(field => field.path === path)!, variables)
}

const textProblems = (pattern: string) =>
  nodeProblems(make('detectText', { texts: [{ id: 'a', text: { kind: 'literal', type: 'text', value: pattern } }] }), variables)

describe('fields', () => {
  it('find image needs something to find', () => {
    expect(nodeProblems(make('detectImage', {}), variables)).toEqual(['Draw what to find on a screenshot'])
    const target = { left: 0, top: 0, right: 5, bottom: 5 }
    expect(nodeProblems(make('detectImage', { images: [{ id: 'a', screenshotId: 'a', target, tolerance: draft('10') }] }), variables)).toEqual([])
    const images = [{ id: 'a', screenshotId: 'a', target, tolerance: draft('200') }, { id: 'b', label: 'Blue', tolerance: draft('10') }, { id: 'c', tolerance: draft('10') }]
    expect(nodeProblems(make('detectImage', { images }), variables)).toEqual([
      'Blue: Draw what to find on a screenshot', 'Image 3: Draw what to find on a screenshot', 'Image 1: Tolerance (0 to 100): Use 100 or less'
    ])
  })

  it('closing and deleting need to know what', () => {
    expect(nodeProblems(make('killProcess', {}), variables)).toEqual(['Name: Type a name, such as game.exe'])
    expect(nodeProblems(make('deletePath', {}), variables)).toEqual(['Path: Pick what to delete'])
  })

  it.each(NODE_KINDS.filter(kind => !['detectImage', 'triggerScreen', 'killProcess', 'deletePath'].includes(kind)))('a new %s has no mistakes', (kind) => {
    expect(nodeProblems(createNode(kind, { x: 0, y: 0 }), variables)).toEqual([])
  })

  it.each<[NodeKind, string, unknown, string, object?]>([
    ['click', 'at', draft('$variable1'), 'This gives text, not a position'],
    ['click', 'count', draft('0'), 'Use 1 or more'],
    ['click', 'count', draft('$variable1'), 'This gives text, not a number'],
    ['detectImage', 'region', draft('$pos'), 'This gives a position, not a region'],
    ['detectPixel', 'pixels.0.tolerance', draft('200'), 'Use 100 or less'],
    ['detectPixel', 'pixels.0.color', draft('5'), 'This gives a number, not a color'],
    ['typeText', 'text', draft('5'), 'This gives a number, not text'],
    ['openProgram', 'path', draft('5'), 'This gives a number, not text'],
    ['openProgram', 'workingDir', draft('5'), 'This gives a number, not text'],
    ['runCommand', 'command', draft('$pos'), 'This gives a position, not text'],
    ['setVariable', 'value', draft('\'a\''), 'This gives text, not a number', { variableId: 'health' }],
    ['log', 'message', draft('$nothing'), 'There is no variable $nothing'],
    ['detectImage', 'savePositionTo', 'variable1', 'This needs a variable that holds a position, but $variable1 holds text'],
    ['detectImage', 'savePositionTo', 'gone', 'This variable was deleted, or belongs to another function'],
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
    expect(textProblems('HP: \\d+')).toEqual([])
  })

  it('only opens web pages', () => {
    const url = (text: string) => problem('openUrl', 'url', draft(text))
    expect(url('\'https://example.com/a?b=c\'')).toBeUndefined()
    // Not known before it runs.
    expect(url('$variable1')).toBeUndefined()
    for (const text of ['\'example.com\'', '\'file:///C:/a.exe\'', '\'C:\\a.exe\'', '\'https://\'', '\' https://a.com\'']) {
      expect(url(text), text).toBe('Start with http:// or https://')
    }
  })

  it('only deletes one exact path', () => {
    const path = (text: string) => problem('deletePath', 'path', draft(`'${text}'`))
    for (const text of ['C:\\Games\\old', '\\\\server\\share\\old', 'old.txt']) expect(path(text), text).toBeUndefined()
    for (const text of ['C:\\*', 'a?.txt']) expect(path(text), text).toBe('Use one exact path, without * or ?')
    for (const text of ['C:', 'C:\\', 'd:/', '\\', '/', '\\\\server\\share', '\\\\server\\share\\']) expect(path(text), text).toBe('This is a whole drive')
    expect(path(' ')).toBe('Pick what to delete')
  })

  it('checks schedules', () => {
    const schedule = (change: object) => nodeProblems(make('triggerTime', { schedule: { ...newSchedule(), ...change } }), variables)
    expect(schedule({ every: { amount: draft('0'), unit: 'hours' } })).toEqual(['Every: Use 1 or more'])
    expect(schedule({ every: { amount: draft('9'), unit: 'milliseconds' } })).toEqual(['Every: Use 10 or more'])
    expect(schedule({ every: { amount: draft('$variable1'), unit: 'seconds' } })).toEqual(['Every: This gives text, not a number'])
    expect(schedule({ kind: 'daily', daily: { time: '25:00', weekdays: [] } })).toEqual(['At: Use a time such as 18:00', 'On: Pick at least one day'])
    expect(schedule({ kind: 'daily', daily: { time: '', weekdays: ['mon'] } })).toEqual(['At: Pick a time'])
    expect(schedule({ kind: 'once', once: 'soon' })).toEqual(['On: This isn\'t a date and time'])
    // Only the one that is on counts.
    expect(schedule({ kind: 'once', once: '2027-01-31T18:00', daily: { time: '', weekdays: [] } })).toEqual([])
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
    expect(textProblems('(')).toHaveLength(1)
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
    const cases = (value: string, comparand: string) =>
      nodeProblems(make('switch', { value: draft(value), cases: [{ id: 'a', comparand: draft(comparand), matchCase: false }] }), variables)
    expect(cases('$health', '5')).toEqual([])
    expect(cases('$health', '\'a\'')).toEqual(['Case 1: This gives text, not a number'])
    expect(cases('$health', '$health * 2 + 1')).toEqual([])
    expect(cases('$variable1', '\'a\'')).toEqual([])
    expect(cases('$variable1', '$variable1 == \'a\'')).toEqual(['Case 1: This gives true or false, not text'])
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

describe('what a schedule is called', () => {
  const text = (change: object) => scheduleText({ ...newSchedule(), ...change })

  it.each([
    [{}, 'Every 30 seconds'],
    [{ every: { amount: draft('1'), unit: 'hours' } }, 'Every hour'],
    [{ every: { amount: draft('250'), unit: 'milliseconds' } }, 'Every 250 ms'],
    [{ every: { amount: draft('$pause'), unit: 'seconds' } }, 'Every $pause seconds'],
    [{ kind: 'daily' }, 'Every day at 18:00'],
    [{ kind: 'daily', daily: { time: '07:30', weekdays: ['fri', 'mon', 'wed', 'tue', 'thu'] } }, 'Mon to Fri at 07:30'],
    [{ kind: 'daily', daily: { time: '07:30', weekdays: ['sun', 'mon'] } }, 'Mon, Sun at 07:30'],
    [{ kind: 'once' }, '']
  ])('%o', (change, expected) => expect(text(change)).toBe(expected))

  it('shows the date', () => expect(text({ kind: 'once', once: '2027-01-31T18:00' })).toMatch(/2027/))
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
