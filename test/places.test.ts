import { describe, expect, it } from 'vitest'
import { measuredFrom, placeOf } from '~/lib/nodes/places'
import { createNode, definitionOf } from '~/lib/nodes/registry'
import { draft } from '~/lib/nodes/values'
import type { CanvasNode, NodeKind, Variable } from '~/types/space'

const target: Variable = { id: 't', name: 'target', type: 'position', initial: { x: 30, y: 40, origin: { kind: 'desktop' } } }

describe('where a position is', () => {
  it('knows plain numbers', () => {
    expect(placeOf('position(40, -80)', [])).toEqual({ x: 40, y: -80, from: '', isFixed: true, usesVariables: false })
    expect(placeOf('[1, 2]', [])).toMatchObject({ x: 1, y: 2, isFixed: true })
  })

  it('works out a formula with starting values', () => {
    expect(placeOf('$target', [target])).toEqual({ x: 30, y: 40, from: 'desktop', isFixed: false, usesVariables: true })
    expect(placeOf('$target + [5.4, 5]', [target])).toMatchObject({ x: 35, y: 45 })
    expect(placeOf('center([0, 0, 10, 20])', [])).toMatchObject({ x: 5, y: 10, isFixed: false, usesVariables: false })
  })

  it('has none for what is empty, wrong, unknown or random', () => {
    for (const text of ['', '$target', '[1,', '5', 'random_point([0, 0, 9, 9])', 'position(random(1, 5), 2)']) expect(placeOf(text, [])).toBeUndefined()
  })

  it('says what it\'s measured from', () => {
    expect(['', 'desktop', 'side'].map(measuredFrom)).toEqual(['the focused window', 'the whole desktop', 'the screen side'])
  })
})

describe('summaries with a position', () => {
  const at = draft('position(1, 2)')
  const made = (kind: NodeKind, change: object) => ({ ...createNode(kind, { x: 0, y: 0 }), ...change }) as CanvasNode
  const context = { variableName: () => undefined, nodeTitle: () => undefined, functionOf: () => undefined }

  it.each([
    ['click', { at }, 'Left at position(1, 2)', ['at']],
    ['click', { at, count: draft('2') }, '2 Left at position(1, 2)', ['at']],
    ['click', { count: draft('2'), modifiers: ['ctrl'] }, '2 Ctrl + Left', []],
    ['click', { at, count: draft('2'), mode: 'down' }, 'Left down at position(1, 2)', ['at']],
    ['drag', { from: at, to: draft('$target') }, 'from position(1, 2) to $target', ['from', 'to']],
    ['drag', { from: at, to: at, motion: 'path', pathId: 'p' }, 'along a recorded path', []],
    ['moveMouse', { to: at }, 'to position(1, 2)', ['to']],
    ['scroll', { at }, 'down 1 at position(1, 2)', ['at']],
    ['detectPixel', { at, pixels: [{ id: 'found', color: draft('#ffffff'), tolerance: draft('10') }] }, '#ffffff at position(1, 2)', ['at']],
    ['detectPixel', { at, where: 'area', region: draft('$spot') }, 'in $spot', []],
    ['triggerScreen', { at, look: 'pixel' }, 'at position(1, 2)', ['at']]
  ] as [NodeKind, object, string, string[]][])('%s %j', (kind, change, text, paths) => {
    const node = made(kind, change)
    const { summary, parts } = definitionOf(kind)
    expect(summary(node, context)).toBe(text)
    expect(parts!(node).flatMap(({ path }) => path ?? [])).toEqual(paths)
  })
})
