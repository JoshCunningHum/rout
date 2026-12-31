import { beforeEach, describe, expect, it } from 'vitest'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { fragmentFromText, fragmentToText } from '~/lib/editor/clipboard'
import { groupAt, isOn, moveOutside } from '~/lib/editor/groups'
import { emptyGraph } from '~/lib/spaces/store'

let editor: ReturnType<typeof useSpaceEditor>
let a: string, b: string, c: string

const box = (id: string) => editor.boxes.get(id)!
const parentOf = (id: string) => editor.nodes.get(id)?.parentId
const at = (id: string) => editor.positions.get(id)!
const wire = (source: string, target: string) => editor.connect({ source, sourceHandle: 'out', target, targetHandle: 'in' })
const group = (...ids: string[]) => editor.createGroup(ids)!

// Runs a change, and checks that one undo takes all of it back.
function once<T>(change: () => T): T {
  const byId = () => [...editor.nodes.values(), ...editor.edges.values()].sort((x, y) => x.id.localeCompare(y.id))
  const before = byId()
  const result = change()
  const after = byId()
  editor.undo()
  expect(byId()).toEqual(before)
  editor.redo()
  expect(byId()).toEqual(after)
  return result
}

beforeEach(() => {
  editor = useSpaceEditor(emptyGraph(), { save: async () => {} })
  // End has no summary, so it's 200 by 40.
  a = editor.add('end', { x: 0, y: 0 })
  b = editor.add('end', { x: 300, y: 100 })
  c = editor.add('end', { x: 1000, y: 1000 })
})

describe('the box', () => {
  it('fits its nodes with room around them, and more on top', () => {
    expect(box(once(() => group(a, b)))).toEqual({ x: -20, y: -44, width: 540, height: 204 })
  })

  it('grows and shrinks with its nodes', () => {
    const id = group(a, b)
    editor.move([{ id: b, position: { x: 500, y: 100 } }])
    expect(box(id).width).toBe(740)
    editor.move([{ id: b, position: { x: 100, y: 100 } }])
    expect(box(id).width).toBe(340)
  })

  it('fits a group inside it', () => {
    const inner = group(a, b)
    const outer = group(inner, c)
    expect(parentOf(inner)).toBe(outer)
    expect(box(outer)).toMatchObject({ x: -40, y: -88 })
  })

  it('counts every row of a node', () => {
    const choice = editor.add('if', { x: 0, y: 500 })
    // Two outputs under the title.
    expect(box(group(choice)).height).toBeGreaterThanOrEqual(40 + 2 * 20 + 10 + 64)
  })

  it('keeps the size it was given as its smallest', () => {
    const id = group(a, b)
    once(() => editor.resizeGroup(id, { x: -100, y: -100, width: 800, height: 400 }))
    expect(box(id)).toEqual({ x: -100, y: -100, width: 800, height: 400 })
    expect(editor.smallestGroup(id)).toEqual({ x: -20, y: -44, width: 540, height: 204 })

    editor.move([{ id: b, position: { x: 900, y: 100 } }])
    expect(box(id).width).toBe(1220)
    editor.move([{ id: b, position: { x: 300, y: 100 } }])
    expect(box(id).width).toBe(800)

    once(() => editor.fitGroup(id))
    expect(box(id).width).toBe(540)
  })

  it('can not be smaller than its nodes', () => {
    const id = group(a, b)
    editor.resizeGroup(id, { x: 0, y: 0, width: 50, height: 50 })
    expect(box(id)).toEqual({ x: -20, y: -44, width: 540, height: 204 })
  })
})

describe('what is in it', () => {
  it('takes whole stacks', () => {
    const top = editor.add('wait', { x: 0, y: 500 })
    const low = editor.add('wait', { x: 0, y: 800 })
    editor.stack(low, { upper: top })
    const id = group(low, a)
    expect([parentOf(top), parentOf(low), parentOf(a)]).toEqual([id, id, id])
  })

  it('takes nodes from another group, which goes when it is empty', () => {
    const first = group(a, b)
    const second = once(() => group(a, c))
    expect(parentOf(a)).toBe(second)
    expect(editor.nodes.has(first)).toBe(true)
    once(() => group(b, c))
    expect(editor.nodes.has(first)).toBe(false)
  })

  it('gets nodes that are dropped, added or pasted into it', () => {
    const id = group(a, b)
    once(() => editor.move([{ id: c, position: { x: 50, y: 50 } }], { into: id }))
    expect(parentOf(c)).toBe(id)
    expect(parentOf(editor.add('end', { x: 0, y: 0 }, undefined, undefined, id))).toBe(id)
    const [pasted] = editor.paste(editor.copy([a]), { x: 0, y: 0 }, id)
    expect(parentOf(pasted!)).toBe(id)
  })

  it('never goes inside itself', () => {
    const inner = group(a, b)
    const outer = group(inner, c)
    editor.move([{ id: outer, position: { x: 0, y: 0 } }], { into: inner })
    expect(parentOf(outer)).toBeUndefined()
  })

  it('gets what is stacked onto a node inside, but keeps its own from stacking outside', () => {
    const [top, low] = [500, 800].map(y => editor.add('wait', { x: 0, y })) as [string, string]
    const id = group(top, a)
    expect(editor.canStackAt(top, { upper: low })).toBe(false)
    once(() => editor.stack(low, { upper: top }))
    expect(parentOf(low)).toBe(id)
  })

  it('lets a node out, next to the group', () => {
    const id = group(a, b)
    once(() => editor.leaveGroup([a]))
    expect(parentOf(a)).toBeUndefined()
    const { x, y } = at(a)
    const { x: left, y: top, width, height } = box(id)
    expect(x >= left + width || x + 200 <= left || y >= top + height || y + 40 <= top).toBe(true)
  })

  it('lets a node out to the outer group', () => {
    const inner = group(a, b)
    const outer = group(inner, c)
    editor.leaveGroup([a])
    expect(parentOf(a)).toBe(outer)
  })

  it('goes with its last node, and so does the group around it', () => {
    const outer = group(group(a, b))
    once(() => editor.remove([a, b]))
    expect(editor.nodes.has(outer)).toBe(false)
    expect([...editor.nodes.keys()]).toEqual([c])
  })
})

describe('acting on a group', () => {
  it('moves everything inside', () => {
    const outer = group(group(a, b), c)
    const { x, y } = at(outer)
    once(() => editor.move([{ id: outer, position: { x: x + 10, y: y + 5 } }]))
    expect([at(a), at(b), at(c)]).toEqual([{ x: 10, y: 5 }, { x: 310, y: 105 }, { x: 1010, y: 1005 }])
    expect(at(outer)).toMatchObject({ x: x + 10, y: y + 5 })
  })

  it('deletes everything inside, and ungrouping only the box', () => {
    const id = group(a, b)
    expect(once(() => editor.ungroup(id)).sort()).toEqual([a, b].sort())
    expect([editor.nodes.has(id), parentOf(a)]).toEqual([false, undefined])

    const again = group(a, b)
    once(() => editor.remove([again]))
    expect([...editor.nodes.keys()]).toEqual([c])
  })

  it('duplicates what is inside, without the wires to other nodes', () => {
    const [x, y, z] = [0, 300, 600].map(left => editor.add('wait', { x: left, y: 500 })) as [string, string, string]
    wire(x, y)
    wire(y, z)
    const id = group(x, y)
    const copies = once(() => editor.duplicate([id], { x: 0, y: 400 }))
    expect(copies).toHaveLength(1)
    const inside = [...editor.nodes.values()].filter(node => node.parentId === copies[0])
    expect(inside).toHaveLength(2)
    expect(box(copies[0]!)).toEqual({ ...box(id), y: box(id).y + 400 })
    const ids = new Set(inside.map(node => node.id))
    const wires = [...editor.edges.values()].filter(edge => ids.has(edge.source) || ids.has(edge.target))
    expect(wires).toHaveLength(1)
  })

  it('survives copying as text', () => {
    const id = group(a, b)
    const [copy] = editor.paste(fragmentFromText(fragmentToText(editor.copy([id])))!, { x: 0, y: 600 })
    expect(editor.nodes.get(copy!)?.kind).toBe('group')
    expect(box(copy!).width).toBe(box(id).width)
  })

  it('turns off everything inside, which keeps its own setting', () => {
    const outer = group(group(a, b), c)
    editor.toggleEnabled([b])
    once(() => editor.toggleEnabled([outer]))
    expect([a, b, c].map(id => isOn(id, editor.nodes))).toEqual([false, false, false])
    expect(editor.nodes.get(a)?.enabled).toBe(true)
    editor.toggleEnabled([outer])
    expect([a, b, c].map(id => isOn(id, editor.nodes))).toEqual([true, false, true])
  })
})

it('finds the innermost group at a point', () => {
  const inner = group(a, b)
  const outer = group(inner, c)
  expect(groupAt({ x: 10, y: 10 }, editor.boxes, editor.nodes)).toBe(inner)
  expect(groupAt({ x: 900, y: 900 }, editor.boxes, editor.nodes)).toBe(outer)
  expect(groupAt({ x: 5000, y: 0 }, editor.boxes, editor.nodes)).toBeUndefined()
})

it('moves a box past the nearest edge', () => {
  const other = { x: 0, y: 0, width: 100, height: 100 }
  expect(moveOutside({ x: 90, y: 40, width: 20, height: 20 }, other)).toEqual({ x: 30, y: 0 })
  expect(moveOutside({ x: 200, y: 0, width: 20, height: 20 }, other)).toEqual({ x: 0, y: 0 })
})
