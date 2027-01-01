import { describe, expect, it } from 'vitest'
import { SCRIPT_SETTINGS } from '~/constants/script-settings'
import { createNode } from '~/lib/nodes/registry'
import { draft } from '~/lib/nodes/values'
import { addBatch, callsAround, describe as describeLine, durationOf, resultOf, searchRows, tookOf, visibleRows, type LoggedPart, type LogLine } from '~/lib/run-log'
import { emptyGraph } from '~/lib/spaces/store'
import { ahk } from '~/lib/translators/ahk'
import { liveScript, scriptOf, standaloneScript } from '~/lib/translators/space-script'
import type { CanvasNode, NodeKind, Variable } from '~/types/space'
import { FLOW_CASES, programOf } from './flow-cases'

const line = (number: number, change: Partial<LogLine> = {}): LogLine =>
  ({ number, at: 0, kind: 'step', level: 'info', flow: 1, depth: 0, node: 'n', ms: 0, text: 'Found', ...change })
const numbers = (lines: LogLine[]) => lines.map(({ number }) => number)

describe('the list', () => {
  it('adds what is new, and only keeps the latest', () => {
    const first = addBatch([], { reset: true, lines: [line(1), line(2)] }, 3)
    const second = addBatch(first, { reset: false, lines: [line(3), line(4)] }, 3)
    expect(numbers(second)).toEqual([2, 3, 4])
    // The virtual list still looks at the old one.
    expect(numbers(first)).toEqual([1, 2])
    expect(addBatch(second, { reset: true, lines: [] })).toEqual([])
  })

  it('says what happened', () => {
    expect(resultOf(line(1, { kind: 'end' }))).toBe('The flow ended')
    expect(resultOf(line(1, { kind: 'end', level: 'error', text: 'Oh no' }))).toBe('Oh no')
    // In the time zone of this computer, as the log shows it.
    const at = new Date(2027, 0, 1, 9, 5, 7, 42).getTime()
    expect(describeLine({ line: line(1, { at, level: 'warning', flow: 7, ms: 1500 }) }, 'Look')).toBe('09:05:07.042  1.50s   #7  WARNING  Look  Found')
  })
})

describe('searching', () => {
  const lines = [
    line(1, { kind: 'start', text: '' }), line(2, { kind: 'call', node: 'call', text: '' }), line(3, { depth: 1, kind: 'call', node: 'call', text: '' }),
    line(4, { flow: 2, kind: 'call', node: 'call', text: '' }), line(5, { depth: 2, text: 'Not found' }), line(6, { depth: 1 }), line(7, { node: 'gone', text: '' })
  ]
  const search = (text: string) => searchRows(lines, text, id => ({ n: 'Find image', call: 'Heal' })[id]).map(({ line }) => line.number)

  it('looks at the names of nodes and at the results', () => {
    expect(search(' FOUND ')).toEqual([5, 6])
    expect(search('heal')).toEqual([2, 3, 4])
    expect(search('image not')).toEqual([5])
    expect(search('started')).toEqual([1])
    expect(search('nothing')).toEqual([])
  })

  it('knows the calls around a line', () => {
    expect([5, 6, 7, 2, 99].map(number => callsAround(lines, number))).toEqual([[3, 2], [2], [], [], []])
  })
})

describe('how long it took', () => {
  it.each([
    [0, '   0ms'], [12, '  12ms'], [999, ' 999ms'], [1000, '1.00s '], [9994, '9.99s '], [9999, '10.0s '], [12_340, '12.3s '],
    [60_000, '1.00m '], [754_000, '12.6m '], [7_200_000, ' 120m '], [6e9, '9999m ']
  ])('%i ms is "%s"', (ms, text) => expect(durationOf(ms)).toBe(text))

  it('is everything inside for a call, also while it is closed', () => {
    const lines = [line(1, { kind: 'call', at: 1000, ms: 1 }), line(2, { depth: 1, at: 1500, ms: 500 }), line(3, { depth: 1, at: 3000, ms: 20 }), line(4, { at: 9000, ms: 40 })]
    for (const isClosed of [true, false]) expect(visibleRows(lines, () => isClosed).map(tookOf).filter((_, index, all) => index === 0 || index === all.length - 1)).toEqual(['2.00s ', '  40ms'])
  })

  it('is empty for what takes no time', () => expect(tookOf({ line: line(1, { kind: 'start' }) })).toBe(''))
})

describe('calls of functions', () => {
  const call = (number: number, depth = 0, change: Partial<LogLine> = {}) => line(number, { kind: 'call', depth, ...change })
  const shown = (lines: LogLine[], ...closed: number[]) => visibleRows(lines, number => closed.includes(number))
  const numbersOf = (lines: LogLine[], ...closed: number[]) => shown(lines, ...closed).map(row => row.line.number)
  // 1 calls 2, 3 calls 4 and 5 is back in it.
  const nested = [call(1), line(2, { depth: 1 }), call(3, 1), line(4, { depth: 2 }), line(5, { depth: 1 }), line(6)]

  it('hides what is inside of a closed one', () => {
    expect(numbersOf(nested)).toEqual([1, 2, 3, 4, 5, 6])
    expect(numbersOf(nested, 3)).toEqual([1, 2, 3, 5, 6])
    expect(numbersOf(nested, 1)).toEqual([1, 6])
    expect(numbersOf(nested, 1, 3)).toEqual([1, 6])
  })

  it('only has an arrow when something is inside', () => {
    expect(shown([...nested, call(7), line(8)], 3).map(({ isOpen }) => isOpen)).toEqual([true, undefined, false, undefined, undefined, undefined, undefined])
  })

  it('keeps the lines of another flow out of it', () => {
    const mixed = [call(1), line(2, { depth: 1 }), line(3, { flow: 2, kind: 'start' }), call(4, 0, { flow: 2 }), line(5, { flow: 2, depth: 1 }), line(6, { depth: 1 }), line(7)]
    expect(numbersOf(mixed, 1)).toEqual([1, 3, 4, 5, 7])
    expect(numbersOf(mixed, 4)).toEqual([1, 2, 3, 4, 6, 7])
  })

  it('shows the worst of what it hides, and always how the flow ended', () => {
    const warned = [call(1), line(2, { depth: 1, level: 'warning' }), line(3, { depth: 1 })]
    expect(shown(warned, 1)).toMatchObject([{ inside: 'warning' }])
    const failed = [call(1), call(2, 1), line(3, { kind: 'end', level: 'error' })]
    expect(shown(failed, 1)).toMatchObject([{ inside: 'error' }, { line: { number: 3 } }])
  })

  it('can start in the middle, once old lines are gone', () => {
    expect(numbersOf([line(8, { depth: 2 }), call(9, 1), line(10, { depth: 2 }), line(11, { depth: 1 })], 9)).toEqual([8, 9, 11])
  })

  it('indents what is copied', () => {
    expect(describeLine({ line: line(1, { depth: 2 }) }, 'Look', true)).toMatch(/#1 {6}Look {2}Found$/)
  })
})

describe('what a script logs', () => {
  const node = (kind: NodeKind, id: string, change: object = {}) => ({ ...createNode(kind, { x: 0, y: 0 }), id, ...change }) as CanvasNode
  const variables: Variable[] = [
    { id: 'n', name: 'health', type: 'number', initial: 0 },
    { id: 't', name: 'seen', type: 'text', initial: '' }
  ]
  const nodes = [
    node('triggerKey', 'key', { keys: '<F5>' }),
    node('setVariable', 'number', { variableId: 'n', value: draft('5') }),
    node('setVariable', 'text', { variableId: 't', value: draft('\'x\'') }),
    node('typeText', 'type', { text: draft('\'hunter2\'') }),
    node('detectPixel', 'look', { at: draft('[1, 2]'), pixels: [{ id: 'found', color: draft('#ff0000'), tolerance: draft('10') }] }),
    node('log', 'log', { level: 'warning', message: draft('\'At \' + $health') })
  ]
  const edges = nodes.slice(1).map(({ id }, index) => ({ id: `e${index}`, source: nodes[index]!.id, sourceHandle: nodes[index]!.kind === 'detectPixel' ? 'found' : 'out', target: id, targetHandle: 'in' }))
  const { translation } = scriptOf({ space: { id: 'a', name: 'Farm' }, graph: { ...emptyGraph(), variables, nodes, edges }, paths: [] })
  const about = translation!.about.join('\n')

  it('has the node of each step, and the message of a Log node', () => {
    for (const { id } of nodes) expect(about).toContain(`node: "${id}"`)
    expect(about).toContain('level: "warning", message: (this, flow) => ')
    expect(about).toContain('ways: Map("s5", "Found", "", "Not found")')
  })

  it('only says that a text changed', () => {
    expect(about).toContain('saves: "health", value: "v_health"')
    expect(about).toContain('saves: "seen", summary')
  })

  it('says what its formulas gave, and what a variable was before and after', () => {
    const { liveCode } = translation!
    expect(liveCode).toContain('flow.Show(2, this.v_health)\n    this.v_health := flow.Show(1, 5)\n    flow.Show(3, this.v_health)')
    expect(liveCode).toContain('flow.Type(flow.Show(1, "hunter2"), ')
    expect(liveCode).toContain('RoutTool.FindPixel(flow, [{ color: flow.Show(1, ')
  })

  it('is only in a live script', () => {
    expect(liveScript(translation!).code).toContain(about)
    expect(standaloneScript(translation!)).not.toContain('.about[')
    expect(standaloneScript(translation!)).not.toMatch(/flow\.Show\(\d/)
  })

  // By the name of each part, in the order of their numbers.
  const toldOf = (code: string) => [...code.matchAll(/\.told\.Push\((".*")\)/g)]
    .map(match => JSON.parse(`{${match[1]!.slice(1, -1).replace(/`(.)/g, '$1')}}`) as LoggedPart)
  const withoutShow = (code: string) => {
    let plain = code
    for (let at = plain.indexOf('flow.Show('); at >= 0; at = plain.indexOf('flow.Show(')) {
      const start = at + 'flow.Show('.length
      let [end, depth, isText] = [start, 1, false]
      for (; depth; end++) {
        const character = plain[end]
        if (character === '`') end++
        else if (character === '"') isText = !isText
        else if (!isText && character === '(') depth++
        else if (!isText && character === ')') depth--
      }
      const inside = plain.slice(start, end - 1).replace(/^\d+, /, '').replace(/, true$/, '')
      plain = plain.slice(0, at) + inside + plain.slice(end)
    }
    // What a variable had before and after is a line of its own.
    return plain.replace(/\n +this\.v_\w+(?=\n)/g, '')
  }

  it('does the same as one on its own', () => {
    for (const { specs, wires } of FLOW_CASES) {
      const { code, liveCode } = ahk.translate(programOf(specs, wires), { space: { id: 'a', name: 'a' }, settings: SCRIPT_SETTINGS, titleOf: id => id, paths: new Map() })
      expect(withoutShow(liveCode)).toBe(code)
    }
    expect(withoutShow(translation!.liveCode)).toBe(translation!.code)
  })

  it('says what was compared in a condition', () => {
    const condition = { kind: 'formula' as const, value: draft('$health + 1 < min($health, $limit) && !key_down(\'a\')') }
    const branches = [{ id: 'low', condition }]
    // One variable changes, and the other never does.
    const graph = {
      ...emptyGraph(),
      variables: [...variables, { id: 'l', name: 'limit', type: 'number' as const, initial: 50 }],
      nodes: [nodes[0]!, node('setVariable', 'change', { variableId: 'n', value: draft('random(1, 9)') }), node('if', 'check', { branches })],
      edges: [['key', 'change'], ['change', 'check']].map(([source, target]) => ({ id: source!, source: source!, sourceHandle: 'out', target: target!, targetHandle: 'in' }))
    }
    const { translation } = scriptOf({ space: { id: 'a', name: 'Farm' }, graph, paths: [] })
    expect(toldOf(translation!.about.join('\n')).slice(3)).toEqual([
      { kind: 'part', written: '$health' },
      { kind: 'part', written: '$health' },
      { kind: 'part', written: 'min($health, 50)' },
      { kind: 'part', written: 'key_down(\'a\')' },
      { kind: 'check', written: '$health + 1 < min($health, $limit) && !key_down(\'a\')', short: '$health + 1 < min($health, 50) && !key_down(\'a\')' }
    ])
    expect(translation!.liveCode).toMatch(/if flow\.Show\(5, .*, true\)\n/)
    expect(withoutShow(translation!.liveCode)).toBe(translation!.code)
  })
})
