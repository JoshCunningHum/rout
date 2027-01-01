import { describe, expect, it } from 'vitest'
import { callsOf } from '~/lib/editor/functions'
import { excerpt, findNodes, rangesIn, textsOf } from '~/lib/editor/search'
import { createNode, type SummaryContext } from '~/lib/nodes/registry'
import { draft } from '~/lib/nodes/values'
import type { CanvasNode, NodeKind, NodeOf } from '~/types/space'

const make = <Kind extends NodeKind>(kind: Kind, id: string, change: Partial<NodeOf<Kind>> = {}) =>
  ({ ...createNode(kind, { x: 0, y: 0 }), id, ...change }) as CanvasNode

const called = make('function', 'f', {
  label: 'Open Panel',
  points: [{ id: 'p', label: 'start', direction: 'in', offset: 10 }, { id: 'q', label: 'No panel', direction: 'out', offset: 50 }],
  parameters: [{ id: 'delay', name: 'delay', type: 'number', initial: 77 }]
})
const nodes = [
  called,
  make('functionCall', 'call', { functionId: 'f', values: { delay: draft('$ClickDelay * 4') } }),
  make('click', 'click', { label: 'Confirm', at: draft('position(617, 1181)') }),
  make('click', 'plain'),
  make('log', 'log', { message: draft('"No Panel Found"'), level: 'error' }),
  make('wait', 'wait', { ms: draft('$ClickDelay') }),
  make('script', 'script', { code: 'first := 1\n  second := StrLen("needle in it")\nlast := 3' }),
  make('comment', 'note', { text: 'Remember\nthe milk' }),
  make('setVariable', 'set', { variableId: 'v', value: draft('1') }),
  make('if', 'if', { branches: [{ id: 'b', label: 'Ready', condition: { kind: 'group', match: 'all', conditions: [{ kind: 'formula', value: draft('$hidden > 2') }] } }] }),
  make('detectText', 'read', { texts: [{ id: 'found', label: 'Ship', text: draft('Sci.*') }, { id: 't2' }], waitTimeoutMS: 1234 })
]
const context: SummaryContext = {
  variableName: id => id === 'v' ? 'score' : undefined,
  nodeTitle: () => undefined,
  functionOf: id => nodes.find(node => node.id === id && node.kind === 'function') as NodeOf<'function'> | undefined
}
const find = (text: string) => findNodes(nodes, text, context)
const ids = (text: string) => find(text).map(({ node }) => node.id)
// The letters that are marked, by place.
const marked = (text: string, id: string) => find(text).find(({ node }) => node.id === id)?.found
  .map(({ place, text, ranges }) => `${place}: ${ranges.map(([from, to]) => text.slice(from, to)).join('|')}`)

describe('finding nodes', () => {
  it('looks at titles, kinds, labels, and what is in the form', () => {
    expect(ids('confirm')).toEqual(['click'])
    expect(marked('click', 'click')).toEqual(['type: Click', 'field: Click'])
    expect(marked('1181', 'click')).toEqual(['summary: 1181', 'field: 1181'])
    expect(marked('start', 'f')).toEqual(['point.p: start'])
    expect(marked('start', 'call')).toEqual(['in.p: start'])
    expect(marked('ready', 'if')).toEqual(['out.b: Ready'])
    expect(ids('hidden')).toEqual(['if'])
    expect(ids('needle')).toEqual(['script'])
    expect(marked('milk', 'note')).toEqual(['summary: milk', 'field: milk'])
    expect(ids('$score')).toEqual(['set'])
    expect(ids('sci.*')).toEqual(['read'])
    expect(ids('1234')).toEqual(['read'])
    expect(ids('77')).toEqual(['f'])
    expect(ids('$clickdelay')).toEqual(['wait', 'call'])
    expect(ids('   ')).toEqual([])
    expect(ids('xyzxyz')).toEqual([])
  })

  it('needs every word, in any place of the same node', () => {
    expect(ids('click confirm')).toEqual(['click'])
    expect(ids('confirm needle')).toEqual([])
    expect(marked('no panel', 'f')).toEqual(['title: Panel', 'point.q: No|panel'])
  })

  it('has the best ones first', () => {
    expect(ids('click').slice(0, 2)).toEqual(['plain', 'click'])
    expect(ids('open panel').slice(0, 2)).toEqual(['f', 'call'])
    expect(ids('panel').at(-1)).toBe('log')
  })

  it('takes a word that is nowhere for a typo', () => {
    expect(ids('confrim')).toEqual(['click'])
    expect(ids('click confirn')).toEqual(['click'])
    expect(marked('confirn', 'click')).toEqual(['title: Confir'])
  })

  it('leaves out ids, field names, and points without a label on the canvas', () => {
    const texts = nodes.flatMap(node => textsOf(node, context)).map(({ text }) => text)
    expect(texts).not.toContain('v')
    expect(texts).not.toContain('In')
    expect(texts).not.toContain('Done')
    expect(ids('tolerance')).toEqual([])
    // It doesn't show while it's off.
    expect(textsOf(make('triggerMouse', 'm', { range: draft('[1, 2, 3, 4]') }), context).some(({ text }) => text.includes('[1'))).toBe(false)
  })
})

describe('showing what was found', () => {
  const shown = (text: string, word: string, longest?: number) => {
    const at = text.indexOf(word)
    const result = excerpt(text, [[at, at + word.length]], longest)
    return [result.text, ...result.ranges.map(([from, to]) => result.text.slice(from, to))]
  }

  it('is the line around the match', () => {
    expect(shown('one\n  two three\nfour', 'three')).toEqual(['two three', 'three'])
    expect(shown('one', 'one')).toEqual(['one', 'one'])
    expect(shown('a\nb', 'a')).toEqual(['a', 'a'])
    expect(shown(`${'x'.repeat(50)} needle`, 'needle')).toEqual([`…${'x'.repeat(14)} needle`, 'needle'])
  })

  it('splits over the parts of a line', () => {
    expect(rangesIn([[3, 8]], 0, 5)).toEqual([[3, 5]])
    expect(rangesIn([[3, 8]], 6, 4)).toEqual([[0, 2]])
    expect(rangesIn([[3, 8]], 9, 4)).toEqual([])
  })
})

it('knows the calls of a function', () => {
  const byId = new Map(nodes.map(node => [node.id, node]))
  expect(callsOf('f', byId)).toEqual(['call'])
  expect(callsOf('other', byId)).toEqual([])
})
