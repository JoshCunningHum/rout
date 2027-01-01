import { beforeEach, describe, expect, it } from 'vitest'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { callable, canJoin, linkProblems, pointTops, scopeOf } from '~/lib/editor/functions'
import { isOn } from '~/lib/editor/groups'
import { nodeInputs, nodeOutputs, nodeTitle } from '~/lib/nodes/registry'
import { emptyGraph } from '~/lib/spaces/store'
import type { NodeKind, NodeOf } from '~/types/space'

let editor: ReturnType<typeof useSpaceEditor>

const node = (x: number, kind: NodeKind = 'wait', y = 0) => editor.add(kind, { x, y })
const wire = (source: string, target: string, sourceHandle = 'out', targetHandle = 'in') =>
  editor.connect({ source, sourceHandle, target, targetHandle })
const fn = (id: string) => editor.nodes.get(id) as NodeOf<'function'>
const labels = (id: string) => fn(id).points.map(({ direction, label }) => `${direction}:${label}`)
const parentOf = (id: string) => editor.nodes.get(id)?.parentId
const call = (functionId: string, x = 2000) => editor.add('functionCall', { x, y: 0 }, undefined, undefined, undefined, functionId)

// Each wire by the names given here, with the label of the point for a function.
function wires(names: Record<string, string>) {
  const nameOf = (id: string, handle: string) => {
    const found = editor.nodes.get(id)!
    const point = (found.kind === 'functionCall' ? editor.summaryContext.functionOf(found.functionId) : fn(id))?.points?.find(point => point.id === handle)
    const name = Object.keys(names).find(name => names[name] === id) ?? '?'
    return point ? `${name}.${point.label}` : name
  }
  return [...editor.edges.values()].map(edge => `${nameOf(edge.source, edge.sourceHandle)}>${nameOf(edge.target, edge.targetHandle)}`).sort()
}

// Every wire has both ends in the same function, on points that exist.
function expectValid() {
  for (const { source, sourceHandle, target, targetHandle } of editor.edges.values()) {
    expect(scopeOf({ id: source, handle: sourceHandle }, 'source', editor.nodes))
      .toBe(scopeOf({ id: target, handle: targetHandle }, 'target', editor.nodes))
    expect(nodeOutputs(editor.nodes.get(source)!, editor.summaryContext).map(({ id }) => id)).toContain(sourceHandle)
    expect(nodeInputs(editor.nodes.get(target)!, editor.summaryContext).map(({ id }) => id)).toContain(targetHandle)
  }
}

// Runs a change, and checks that one undo takes all of it back.
function once<T>(change: () => T): T {
  const byId = () => [...editor.nodes.values(), ...editor.edges.values()].sort((x, y) => x.id.localeCompare(y.id))
  const before = byId()
  const result = change()
  const after = byId()
  expectValid()
  editor.undo()
  expect(byId()).toEqual(before)
  editor.redo()
  expect(byId()).toEqual(after)
  return result
}

let a: string, b: string, c: string, d: string

beforeEach(() => {
  editor = useSpaceEditor(emptyGraph(), { save: async () => {} });
  [a, b, c, d] = [0, 300, 600, 900].map(x => node(x)) as [string, string, string, string]
})

const chain = () => {
  wire(a, b)
  wire(b, c)
  wire(c, d)
}

describe('creating', () => {
  it('makes points from the wires that cross the border', () => {
    chain()
    const f = once(() => editor.createFunction([b, c])!)
    expect(labels(f)).toEqual(['in:in', 'out:out'])
    expect(wires({ a, b, c, d, f })).toEqual(['a>f.in', 'b>c', 'c>f.out', 'f.in>b', 'f.out>d'])
    expect([parentOf(b), fn(f).label]).toEqual([f, 'Function 1'])
  })

  it('shares a point between wires to the same input', () => {
    const look = node(300, 'detectImage', 300)
    wire(look, d, 'found')
    wire(look, d, 'notFound')
    wire(a, look)
    wire(c, look)
    const f = once(() => editor.createFunction([look, b])!)
    expect(labels(f)).toEqual(['in:in', 'out:out'])
    expect(wires({ a, c, d, look, f })).toEqual(['a>f.in', 'c>f.in', 'f.in>look', 'f.out>d', 'look>f.out', 'look>f.out'])
  })

  it('has a point for each input of the same node', () => {
    // A call with two inputs, reached from both outputs of a node.
    const inner = editor.createFunction([c, d])!
    editor.addPoint(inner, 'in')
    const [first, second] = fn(inner).points.map(({ id }) => id) as [string, string]
    const twice = call(inner)
    const look = node(300, 'detectImage', 300)
    wire(look, twice, 'found', first)
    wire(look, twice, 'notFound', second)
    const f = once(() => editor.createFunction([look, b])!)
    expect(labels(f)).toEqual(['in:in', 'out:out', 'out:out 2'])
  })

  it('starts with one input and no output', () => {
    expect(labels(once(() => editor.createFunction([a, b])!))).toEqual(['in:in'])
    const empty = once(() => node(0, 'function', 500))
    expect(labels(empty)).toEqual(['in:in'])
    expect(fn(empty).label).toBe('Function 2')
    expect(editor.boxes.get(empty)).toEqual({ x: 0, y: 500, width: 400, height: 200 })
  })

  it('turns a group into one', () => {
    chain()
    const group = editor.createGroup([b, c])!
    editor.rename(group, 'Heal')
    once(() => editor.groupToFunction(group))
    expect([fn(group).kind, fn(group).label, labels(group)]).toEqual(['function', 'Heal', ['in:in', 'out:out']])
  })

  it('places points beside the nodes they lead to', () => {
    const low = node(300, 'wait', 400)
    wire(a, low)
    const f = editor.createFunction([b, low])!
    const { y, height } = editor.boxes.get(f)!
    expect(pointTops(fn(f), height).get(fn(f).points[0]!.id)! + y).toBeCloseTo(420, 0)
  })
})

describe('wires across the border', () => {
  it('get a point, using a free one first', () => {
    const f = editor.createFunction([b, c])!
    once(() => wire(a, b))
    expect(labels(f)).toEqual(['in:in'])
    once(() => wire(c, d))
    expect(wires({ a, b, c, d, f })).toEqual(['a>f.in', 'c>f.out', 'f.in>b', 'f.out>d'])
  })

  it('pass both borders between two functions', () => {
    const f = editor.createFunction([a, b])!
    const g = editor.createFunction([c, d])!
    once(() => wire(b, c))
    expect(wires({ b, c, f, g })).toEqual(['b>f.out', 'f.out>g.in', 'g.in>c'])
  })

  it('join again when the node leaves', () => {
    chain()
    const f = editor.createFunction([b, c])!
    once(() => editor.leaveGroup([c]))
    expect(wires({ a, b, c, d, f })).toEqual(['a>f.in', 'b>f.out', 'c>d', 'f.in>b', 'f.out>c'])
    once(() => editor.leaveGroup([b]))
    expect(wires({ a, b, c, d, f })).toEqual(['a>b', 'b>c', 'c>d'])
    // The box stays, empty.
    expect(editor.nodes.has(f)).toBe(true)
  })

  it('join again when the node at the other end comes in', () => {
    chain()
    const f = editor.createFunction([b, c])!
    once(() => editor.move([{ id: d, position: { x: 900, y: 10 } }], { into: f }))
    expect(wires({ a, b, c, d, f })).toEqual(['a>f.in', 'b>c', 'c>d', 'f.in>b'])
  })

  it('join again after ungrouping', () => {
    chain()
    const f = editor.createFunction([b, c])!
    once(() => editor.ungroup(f))
    expect(wires({ a, b, c, d })).toEqual(['a>b', 'b>c', 'c>d'])
  })

  it('come along with a node that is dropped or stacked inside', () => {
    chain()
    const f = editor.createFunction([c])!
    once(() => editor.move([{ id: b, position: { x: 300, y: 10 } }], { into: f }))
    expect(wires({ a, b, c, d, f })).toEqual(['a>f.in', 'b>c', 'c>f.out', 'f.in>b', 'f.out>d'])
  })

  it('keep the way in for a call when the node before it comes in', () => {
    chain()
    const f = editor.createFunction([c])!
    const [before, use] = [node(1700), call(f)]
    wire(before, use, 'out', fn(f).points[0]!.id)
    once(() => editor.move([{ id: b, position: { x: 300, y: 10 } }], { into: f }))
    expect(wires({ a, b, c, d, f, before, use })).toEqual(['a>f.in 2', 'b>c', 'before>use.in', 'c>f.out', 'f.in 2>b', 'f.in>c', 'f.out>d'])
  })

  it('never start on the wrong side of a point', () => {
    const f = editor.createFunction([b, c])!
    const [point] = fn(f).points
    expect(editor.canConnect({ source: f, sourceHandle: point!.id, target: d, targetHandle: 'in' })).toBe(false)
    expect(editor.canConnect({ source: f, sourceHandle: point!.id, target: b, targetHandle: 'in' })).toBe(true)
    expect(editor.canConnect({ source: a, sourceHandle: 'out', target: f, targetHandle: point!.id })).toBe(true)
    expect(editor.canConnect({ source: b, sourceHandle: 'out', target: f, targetHandle: point!.id })).toBe(false)
  })
})

describe('points', () => {
  it('are added with a wire', () => {
    const f = editor.createFunction([b, c])!
    once(() => editor.addPoint(f, 'in', 40, { type: 'source', nodeId: a, handleId: 'out' }))
    expect(wires({ a, f })).toEqual(['a>f.in 2'])
    once(() => editor.addPoint(f, 'out', 40, { type: 'source', nodeId: c, handleId: 'out' }))
    expect(wires({ a, c, f })).toEqual(['a>f.in 2', 'c>f.out'])
  })

  it('go with their wires, also on calls', () => {
    chain()
    const f = editor.createFunction([b, c])!
    const use = call(f)
    const after = node(2300)
    wire(use, after, fn(f).points[1]!.id)
    expect(editor.edges.size).toBe(6)
    once(() => editor.removePoint(f, fn(f).points[1]!.id))
    expect(wires({ a, b, c, f })).toEqual(['a>f.in', 'b>c', 'f.in>b'])
  })

  it('keep their distance', () => {
    const f = node(0, 'function', 500)
    for (let i = 0; i < 12; i++) editor.addPoint(f, 'in', 50)
    const { height } = editor.boxes.get(f)!
    const tops = [...pointTops(fn(f), height).values()].sort((x, y) => x - y)
    expect(tops.slice(1).every((top, index) => top - tops[index]! >= 23.9)).toBe(true)
    expect(tops.at(-1)!).toBeLessThanOrEqual(height)
  })
})

describe('calls', () => {
  it('have the name and points of their function', () => {
    chain()
    const f = editor.createFunction([b, c])!
    const callId = call(f)
    const use = editor.nodes.get(callId)!
    editor.rename(f, 'Heal')
    expect(nodeTitle(use, editor.summaryContext)).toBe('Heal')
    expect(nodeInputs(use, editor.summaryContext).map(({ label }) => label)).toEqual(['in'])
    editor.updatePoint(f, fn(f).points[1]!.id, { label: 'healed' })
    expect(nodeOutputs(use, editor.summaryContext).map(({ label }) => label)).toEqual(['healed'])
    editor.toggleEnabled([f])
    expect(isOn(use.id, editor.nodes)).toBe(false)
  })

  it('take the place of their function, with everything connected to it', () => {
    chain()
    const f = editor.createFunction([b, c])!
    const jump = node(0, 'goTo', 900)
    const [start] = fn(f).points
    editor.update(jump, 'Edit', node => ({ ...node, target: { nodeId: f, handleId: start!.id } }) as NodeOf<'goTo'>)
    const { x, y } = editor.boxes.get(f)!

    once(() => editor.replaceWithCall(f))
    const use = [...editor.nodes.values()].find(node => node.kind === 'functionCall')!
    expect(wires({ a, b, c, d, f, use: use.id })).toEqual(['a>use.in', 'b>c', 'c>f.out', 'f.in>b', 'use.out>d'])
    expect((editor.nodes.get(jump) as NodeOf<'goTo'>).target?.nodeId).toBe(use.id)
    expect(use.position).toEqual({ x, y })
    expect(editor.boxes.get(f)).toMatchObject({ x, y: y + 110 })
    expect(editor.positions.get(b)!.y).toBe(110)
    // Nothing left to replace.
    expect(editor.isUsedOutside(f)).toBe(false)
  })

  it('stay without wires when their function is deleted', () => {
    chain()
    const f = editor.createFunction([b, c])!
    const use = editor.add('functionCall', { x: 0, y: 500 }, { type: 'source', nodeId: d, handleId: 'out' }, undefined, undefined, f)
    expect(wires({ d, use })).toContain('d>use.in')
    once(() => editor.remove([f]))
    expect([...editor.nodes.keys()].sort()).toEqual([a, d, use].sort())
    expect(editor.edges.size).toBe(0)
    expect(linkProblems(editor.nodes.get(use)!, editor.nodes)).toEqual(['This function was deleted'])
  })

  it('keep wires on points with the same name in another function', () => {
    const f = editor.createFunction([a, b])!
    const g = editor.createFunction([c, d])!
    editor.addPoint(f, 'out')
    const [use, before, after] = [call(f), node(1700), node(2300)]
    wire(before, use, 'out', fn(f).points[0]!.id)
    wire(use, after, fn(f).points[1]!.id)
    once(() => editor.setFunction(use, g))
    expect(wires({ before, use, after })).toEqual(['before>use.in'])
  })

  it('never make a function call itself', () => {
    const f = editor.createFunction([a, b])!
    const g = editor.createFunction([c, d])!
    editor.add('functionCall', { x: 0, y: 0 }, undefined, undefined, f, g)
    expect(callable(f, editor.nodes).map(({ id }) => id)).toEqual([g])
    expect(callable(g, editor.nodes)).toEqual([])
    expect(callable(undefined, editor.nodes).map(({ id }) => id)).toEqual([f, g])

    const back = call(f)
    expect(canJoin([back], g, editor.nodes)).toBe(false)
    editor.move([{ id: back, position: { x: 1, y: 1 } }], { into: g })
    expect(parentOf(back)).toBeUndefined()
  })
})

describe('what can be inside', () => {
  it('is never another function, also not in a group', () => {
    const f = editor.createFunction([a, b])!
    const g = editor.createFunction([c, d])!
    const group = editor.createGroup([g])!
    expect(canJoin([group], f, editor.nodes)).toBe(false)
    expect(editor.createFunction([group])).toBeNull()
    expect(editor.createFunction([a])).toBeNull()
    expect(canJoin([f], group, editor.nodes)).toBe(true)
  })

  it('marks a Go to whose target is across the border', () => {
    const jump = node(0, 'goTo', 500)
    editor.update(jump, 'Edit', node => ({ ...node, target: { nodeId: b, handleId: 'in' } }) as NodeOf<'goTo'>)
    expect(linkProblems(editor.nodes.get(jump)!, editor.nodes)).toEqual([])
    editor.createFunction([b, c])
    expect(linkProblems(editor.nodes.get(jump)!, editor.nodes)).toHaveLength(1)
  })
})

describe('copies', () => {
  it('get their own name, and copied calls follow a copied function', () => {
    chain()
    const f = editor.createFunction([b, c])!
    const use = call(f)
    const [copy, copiedCall] = once(() => editor.duplicate([f, use], { x: 0, y: 900 }))
    expect(fn(copy!).label).toBe('Function 2')
    expect((editor.nodes.get(copiedCall!) as NodeOf<'functionCall'>).functionId).toBe(copy)
    // The wires inside, on the points and between the nodes.
    expect([...editor.edges.values()].filter(edge => edge.source === copy || edge.target === copy)).toHaveLength(2)
    const [alone] = editor.duplicate([use], { x: 0, y: 900 })
    expect((editor.nodes.get(alone!) as NodeOf<'functionCall'>).functionId).toBe(f)
  })
})

describe('settings', () => {
  it('stay out of the wires of a space with functions', () => {
    const f = node(0, 'function')
    call(f)
    const windows = [{ exe: { compare: 'equals' as const, text: 'game.exe', matchCase: false } }]
    editor.setOnlyIn(windows)
    editor.setOverrides({ clickRegion: { kind: 'draft', text: '[0, 0, 5, 5]' } })
    expect(editor.edges.size).toBe(0)
    expect(editor.onlyIn).toEqual(windows)
    expect(editor.toGraph().overrides).toBeDefined()
    editor.undo()
    editor.undo()
    expect(editor.onlyIn).toBeUndefined()
    expect(editor.toGraph().overrides).toBeUndefined()
  })
})

describe('calls in a stack', () => {
  let box: string, called: string
  const stacked = () => [...editor.edges.values()].filter(edge => edge.stacked).length
  const drop = (upper: string, lower: string) => editor.stack(lower, { upper })

  beforeEach(() => {
    wire(a, b)
    wire(b, c)
    box = editor.createFunction([b])!
    called = call(box)
  })

  it('works with one input and one output', () => {
    expect(labels(box)).toEqual(['in:in', 'out:out'])
    once(() => drop(d, called))
    const last = node(3000)
    once(() => drop(called, last))
    expect(stacked()).toBe(2)
    expect(editor.positions.get(last)!.x).toBe(editor.positions.get(d)!.x)
  })

  it('does not work for the function itself', () => {
    expect(editor.canStackAt(box, { upper: d })).toBe(false)
  })

  it('works with several points, and uses the first ones', () => {
    editor.addPoint(box, 'in')
    editor.addPoint(box, 'out')
    once(() => drop(d, called))
    const last = node(3000)
    once(() => drop(called, last))
    const first = (direction: string) => fn(box).points.filter(point => point.direction === direction).sort((a, b) => a.offset - b.offset)[0]!.id
    expect([...editor.edges.values()].filter(edge => edge.stacked).map(({ sourceHandle, targetHandle }) => [sourceHandle, targetHandle]))
      .toEqual([['out', first('in')], [first('out'), 'in']])
  })

  it.each(['in', 'out'] as const)('stays when the function gets another %s', (direction) => {
    const last = node(3000)
    drop(d, called)
    drop(called, last)
    once(() => editor.addPoint(box, direction))
    expect(stacked()).toBe(2)
  })

  it('splits when a point goes, and when it calls another function', () => {
    const last = node(3000)
    drop(d, called)
    drop(called, last)
    once(() => editor.removePoint(box, fn(box).points.find(({ direction }) => direction === 'out')!.id))
    expect(stacked()).toBe(1)
    editor.undo()
    expect(stacked()).toBe(2)

    const other = editor.add('function', { x: 5000, y: 0 })
    // That one has a point with the same name as the input, and nothing like the output.
    once(() => editor.setFunction(called, other))
    expect(stacked()).toBe(1)
  })
})
