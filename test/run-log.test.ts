import { describe, expect, it } from 'vitest'
import { createNode } from '~/lib/nodes/registry'
import { draft } from '~/lib/nodes/values'
import { addBatch, describe as describeLine, resultOf, type LogLine } from '~/lib/run-log'
import { emptyGraph } from '~/lib/spaces/store'
import { liveScript, scriptOf, standaloneScript } from '~/lib/translators/space-script'
import type { CanvasNode, NodeKind, Variable } from '~/types/space'

const line = (number: number, change: Partial<LogLine> = {}): LogLine =>
  ({ number, at: 0, kind: 'step', level: 'info', flow: 1, node: 'n', ms: 0, text: 'Found', ...change })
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
    expect(describeLine(line(1, { level: 'warning', flow: 7, ms: 1500 }), 'Look')).toMatch(/^\d\d:00:00\.000 {2}#7 {2}WARNING {2}Look {2}Found {2}\(1\.5 s\)$/)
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
    node('detectPixel', 'look', { at: draft('[1, 2]'), color: draft('#ff0000') }),
    node('log', 'log', { level: 'warning', message: draft('\'At \' + $health') })
  ]
  const edges = nodes.slice(1).map(({ id }, index) => ({ id: `e${index}`, source: nodes[index]!.id, sourceHandle: nodes[index]!.kind === 'detectPixel' ? 'found' : 'out', target: id, targetHandle: 'in' }))
  const { translation } = scriptOf({ space: { id: 'a', name: 'Farm' }, graph: { ...emptyGraph(), variables, nodes, edges }, paths: [] })
  const about = translation!.about.join('\n')

  it('has the node of each step, and the message of a Log node', () => {
    for (const { id } of nodes) expect(about).toContain(`node: "${id}"`)
    expect(about).toContain('level: "warning", message: (this) => ')
    expect(about).toContain('ways: Map("s5", "Found", "", "Not found")')
  })

  it('never has what is typed, or the value of a text', () => {
    expect(about).toContain('saves: "health", value: "v_health"')
    expect(about).toMatch(/saves: "seen" \}/)
    expect(about).not.toContain('hunter2')
  })

  it('is only in a live script', () => {
    expect(liveScript(translation!).code).toContain(about)
    expect(standaloneScript(translation!)).not.toContain('.about[')
  })
})
