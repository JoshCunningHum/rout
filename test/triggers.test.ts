import { describe, expect, it } from 'vitest'
import { countTriggers, startingTriggers } from '~/lib/editor/triggers'
import { createNode } from '~/lib/nodes/registry'
import { emptyGraph } from '~/lib/spaces/store'
import type { CanvasNode, GraphEdge, NodeKind } from '~/types/space'

// `a > b` is a wire. The first letter says what a node is.
const KINDS: Record<string, NodeKind> = { k: 'triggerKey', m: 'triggerMouse', t: 'triggerTime', i: 'if', s: 'switch', c: 'click', f: 'function', g: 'goTo', d: 'detectImage', p: 'detectPixel', o: 'triggerScreen' }

function starting(names: string, wires: string[] = [], change: (nodes: Map<string, CanvasNode>) => void = () => {}) {
  const nodes = new Map(names.split(' ').map((id, index) =>
    [id, { ...createNode(KINDS[id[0]!]!, { x: 0, y: index }), id } as CanvasNode]))
  change(nodes)
  const edges = wires.map((wire): GraphEdge => {
    const [source, target] = wire.split(' > ') as [string, string]
    return { id: wire, source, sourceHandle: 'out', target, targetHandle: 'in' }
  })
  const found = startingTriggers(nodes.values(), edges).map(node => node.id).join(' ')
  expect(countTriggers({ ...emptyGraph(), nodes: [...nodes.values()], edges })).toBe(found ? found.split(' ').length : 0)
  return found
}

describe('triggers that start a flow', () => {
  it('has nothing before them, or only guards', () => {
    expect(starting('k1 m1 t1 c1', ['k1 > c1'])).toBe('k1 m1 t1')
    expect(starting('i1 s1 k1', ['i1 > s1', 's1 > k1'])).toBe('k1')
    expect(starting('i1 i2 k1', ['i1 > k1', 'i2 > k1'])).toBe('k1')
  })

  it('leaves out the ones in the middle of a flow', () => {
    expect(starting('k1 c1 m1', ['k1 > c1', 'c1 > m1'])).toBe('k1')
    expect(starting('k1 i1 m1', ['k1 > i1', 'i1 > m1'])).toBe('k1')
    expect(starting('i1 c1 k1', ['i1 > k1', 'c1 > k1'])).toBe('')
    expect(starting('f1 k1', ['f1 > k1'])).toBe('')
  })

  it('can have something to find in front of it', () => {
    expect(starting('d1 i1 p1 k1 o1', ['d1 > i1', 'i1 > p1', 'p1 > k1', 'd1 > o1'])).toBe('k1 o1')
    expect(starting('k1 d1 k2', ['k1 > d1', 'd1 > k2'])).toBe('k1')
    // A trigger isn't something to look for first.
    expect(starting('o1 k1', ['o1 > k1'])).toBe('o1')
  })

  it('counts a Go to as a wire', () => {
    expect(starting('k1 g1 m1', ['k1 > g1'], nodes =>
      nodes.set('g1', { ...nodes.get('g1')!, target: { nodeId: 'm1', handleId: 'in' } } as CanvasNode))).toBe('k1')
  })

  it('ends on wires that go around', () => {
    expect(starting('i1 i2 k1', ['i1 > i2', 'i2 > i1', 'i2 > k1'])).toBe('k1')
    expect(starting('k1 c1 k2', ['k1 > c1', 'c1 > k1'])).toBe('k2')
  })

  it('goes from top to bottom', () => {
    expect(starting('k1 k2 k3', [], nodes => nodes.set('k1', { ...nodes.get('k1')!, position: { x: 0, y: 9 } }))).toBe('k2 k3 k1')
  })
})
