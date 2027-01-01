import { describe, expect, it } from 'vitest'
import { GRAPH_VERSION } from '~/constants/nodes'
import { fragmentFromText } from '~/lib/editor/clipboard'
import { nodeOutputs } from '~/lib/nodes/registry'
import { readFile } from '~/lib/spaces/space-file'
import { upgradeGraph } from '~/lib/spaces/upgrade'
import type { SpaceGraph } from '~/types/space'

const ID = 'aaaaaaaa-0000-4000-8000-000000000000'
const target = { left: 0, top: 0, right: 5, bottom: 5 }
const base = { enabled: true, position: { x: 0, y: 0 }, waitTimeoutMS: 0 }
const ten = { kind: 'draft', text: '10' }
const pattern = { kind: 'literal', type: 'text', value: 'EXP' }

const spot = { kind: 'draft', text: '[1, 2]' }
const orange = { kind: 'draft', text: '#ff8800' }
const schedule = { kind: 'every', daily: { time: '18:00', weekdays: ['mon'] }, once: '' }

// As version 1 saved it.
const old = {
  version: 1,
  variables: [],
  nodes: [
    { ...base, id: 'image', kind: 'detectImage', label: 'Button', screenshotId: 'picture-1', target, tolerance: ten, savePositionTo: 'spot' },
    { ...base, id: 'empty', kind: 'detectImage', tolerance: ten },
    { ...base, id: 'text', kind: 'detectText', text: pattern, matchCase: true, screenshotId: 'picture-1', target },
    { ...base, id: 'any', kind: 'detectText', matchCase: false },
    { ...base, id: 'pixel', kind: 'detectPixel', at: spot, color: orange, tolerance: ten },
    { ...base, id: 'time', kind: 'triggerTime', schedule: { ...schedule, every: { amount: 5, unit: 'minutes' } } }
  ],
  edges: [
    { id: '1', source: 'image', sourceHandle: 'found', target: 'text', targetHandle: 'in' },
    { id: '2', source: 'image', sourceHandle: 'notFound', target: 'any', targetHandle: 'in' }
  ]
}
const nodes = [
  { ...base, id: 'image', kind: 'detectImage', label: 'Button', savePositionTo: 'spot', images: [{ id: 'found', screenshotId: 'picture-1', target, tolerance: ten }] },
  { ...base, id: 'empty', kind: 'detectImage', images: [{ id: 'found', tolerance: ten }] },
  { ...base, id: 'text', kind: 'detectText', matchCase: true, screenshotId: 'picture-1', target, texts: [{ id: 'found', text: pattern }] },
  { ...base, id: 'any', kind: 'detectText', matchCase: false, texts: [{ id: 'found' }] },
  { ...base, id: 'pixel', kind: 'detectPixel', at: spot, where: 'point', pixels: [{ id: 'found', color: orange, tolerance: ten }] },
  { ...base, id: 'time', kind: 'triggerTime', schedule: { ...schedule, every: { amount: { kind: 'draft', text: '5' }, unit: 'minutes' } } }
]

describe('older spaces', () => {
  it('look for the same, with the same wires', () => {
    const graph = upgradeGraph(old as unknown as SpaceGraph)
    expect(graph).toEqual({ ...old, version: GRAPH_VERSION, nodes })
    for (const node of graph.nodes.filter(({ kind }) => kind !== 'triggerTime')) expect(nodeOutputs(node).map(({ id, label }) => [id, label])).toEqual([['found', 'Found'], ['notFound', 'Not found']])
    expect(upgradeGraph(graph)).toBe(graph)
    expect(upgradeGraph({ ...old, version: 2 } as unknown as SpaceGraph)).toEqual(graph)
  })

  it('come from files', () => {
    const file = (graph: unknown) => JSON.stringify({
      format: 'rout/space',
      formatVersion: 1,
      space: { id: ID, name: 'Old', versions: [ID], graph },
      pictures: [{ id: 'picture-1', png: 'aGk=', source: 'main', name: 'main', left: 0, top: 0, width: 5, height: 5 }],
      paths: []
    })
    expect(readFile(file(old)).space.graph).toMatchObject({ version: GRAPH_VERSION, nodes, edges: old.edges })
    expect(() => readFile(file({ ...old, nodes: 5 }))).toThrow('damaged')
    expect(() => readFile(file({ ...old, nodes: [null] }))).toThrow('damaged')
  })

  it('come from the clipboard', () => {
    expect(fragmentFromText(JSON.stringify({ format: 'rout/nodes', nodes: old.nodes, edges: old.edges }))?.nodes).toEqual(nodes)
  })
})
