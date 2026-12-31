import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { fragmentFromText, fragmentToText } from '~/lib/editor/clipboard'
import { NODE_KINDS, createNode, nodeOutputs } from '~/lib/nodes/registry'
import { draft, emptyCondition } from '~/lib/nodes/values'
import { emptyGraph } from '~/lib/spaces/store'
import type { NodeOf, SpaceGraph } from '~/types/space'

const save = vi.fn<(graph: SpaceGraph) => Promise<void>>()

function setup(graph = emptyGraph()) {
  const editor = useSpaceEditor(graph, { save })
  const wire = (source: string, target: string, sourceHandle = 'out') =>
    editor.connect({ source, sourceHandle, target, targetHandle: 'in' })
  const edges = () => [...editor.edges.values()]
  return { editor, wire, edges }
}

beforeEach(() => {
  vi.useFakeTimers()
  save.mockReset().mockResolvedValue()
})

afterEach(() => vi.useRealTimers())

describe('undo and redo', () => {
  it('undoes and redoes one action at a time', () => {
    const { editor } = setup()
    const a = editor.add('click', { x: 0, y: 0 })
    editor.move([{ id: a, position: { x: 50, y: 20 } }])

    editor.undo()
    expect(editor.nodes.get(a)?.position).toEqual({ x: 0, y: 0 })
    editor.undo()
    expect(editor.nodes.size).toBe(0)
    expect(editor.canUndo).toBe(false)

    editor.redo()
    editor.redo()
    expect(editor.nodes.get(a)?.position).toEqual({ x: 50, y: 20 })
    expect(editor.canRedo).toBe(false)
  })

  it('brings back a removed node with its wires', () => {
    const { editor, wire } = setup()
    const [a, b, c] = [0, 1, 2].map(x => editor.add('wait', { x, y: 0 })) as [string, string, string]
    wire(a, b)
    wire(b, c)
    const before = editor.toGraph()

    editor.remove([b])
    expect(editor.edges.size).toBe(0)
    editor.undo()
    expect(editor.edges.size).toBe(2)
    expect(new Set(editor.toGraph().nodes)).toEqual(new Set(before.nodes))
  })

  it('clears the redo stack on a new edit', () => {
    const { editor } = setup()
    editor.add('click', { x: 0, y: 0 })
    editor.undo()
    editor.add('wait', { x: 0, y: 0 })
    expect(editor.canRedo).toBe(false)
  })

  it('joins typing in one field into one entry, until it is sealed', () => {
    const { editor } = setup()
    const id = editor.add('comment', { x: 0, y: 0 })
    const type = (text: string) =>
      editor.update(id, 'Edit', node => ({ ...node, text }) as NodeOf<'comment'>, { mergeKey: 'text' })
    const text = () => (editor.nodes.get(id) as NodeOf<'comment'>).text

    type('a')
    type('ab')
    editor.seal()
    type('abc')

    editor.undo()
    expect(text()).toBe('ab')
    editor.undo()
    expect(text()).toBe('')
  })

  it('joins quick nudges, but not after a pause', () => {
    const { editor } = setup()
    const id = editor.add('click', { x: 0, y: 0 })
    editor.nudge([id], { x: 10, y: 0 })
    editor.nudge([id], { x: 10, y: 0 })
    vi.advanceTimersByTime(1500)
    editor.nudge([id], { x: 10, y: 0 })

    editor.undo()
    expect(editor.nodes.get(id)?.position.x).toBe(20)
    editor.undo()
    expect(editor.nodes.get(id)?.position.x).toBe(0)
  })

  it('keeps 100 entries and ignores changes that do nothing', () => {
    const { editor } = setup()
    const id = editor.add('click', { x: 0, y: 0 })
    for (let x = 1; x <= 150; x++) editor.move([{ id, position: { x, y: 0 } }])
    editor.move([{ id, position: { x: 150, y: 0 } }])
    editor.rename(id, '  ')

    let steps = 0
    while (editor.canUndo) {
      editor.undo()
      steps++
    }
    expect(steps).toBe(100)
    expect(editor.nodes.get(id)?.position.x).toBe(50)
  })
})

describe('wires', () => {
  it('replaces the wire on an output, in one step', () => {
    const { editor, wire, edges } = setup()
    const [a, b, c] = [0, 1, 2].map(x => editor.add('wait', { x, y: 0 })) as [string, string, string]
    wire(a, b)
    wire(a, c)
    expect(edges().map(edge => edge.target)).toEqual([c])
    editor.undo()
    expect(edges().map(edge => edge.target)).toEqual([b])
  })

  it('accepts many wires on an input', () => {
    const { editor, wire } = setup()
    const [a, b, c] = [0, 1, 2].map(x => editor.add('wait', { x, y: 0 })) as [string, string, string]
    wire(a, c)
    wire(b, c)
    expect(editor.edges.size).toBe(2)
  })

  it('rejects points that do not exist', () => {
    const { editor, wire } = setup()
    const wait = editor.add('wait', { x: 0, y: 0 })
    const end = editor.add('end', { x: 0, y: 0 })
    const comment = editor.add('comment', { x: 0, y: 0 })
    wire(end, wait)
    wire(wait, comment)
    wire(wait, end, 'failed')
    wire(wait, 'missing')
    expect(editor.edges.size).toBe(0)
  })

  it('moves the end of a wire and keeps its id', () => {
    const { editor, wire, edges } = setup()
    const [a, b, c] = [0, 1, 2].map(x => editor.add('wait', { x, y: 0 })) as [string, string, string]
    wire(a, b)
    wire(b, c)
    const [first] = edges()

    // Onto an output that already has a wire.
    editor.connect({ source: b, sourceHandle: 'out', target: b, targetHandle: 'in' }, first!.id)
    expect(edges()).toEqual([{ id: first!.id, source: b, sourceHandle: 'out', target: b, targetHandle: 'in' }])
    editor.undo()
    expect(editor.edges.size).toBe(2)
  })

  it('removes the wire of a removed branch and leaves the others', () => {
    const { editor, wire, edges } = setup()
    const id = editor.add('if', { x: 0, y: 0 })
    const target = editor.add('end', { x: 0, y: 0 })
    editor.update(id, 'Add branch', node => ({
      ...node,
      branches: [...(node as NodeOf<'if'>).branches, { id: 'second', condition: emptyCondition() }]
    }) as NodeOf<'if'>)
    const [first] = (editor.nodes.get(id) as NodeOf<'if'>).branches
    wire(id, target, first!.id)
    wire(id, target, 'second')
    wire(id, target, 'else')

    editor.update(id, 'Remove branch', node => ({
      ...node,
      branches: (node as NodeOf<'if'>).branches.slice(1)
    }) as NodeOf<'if'>)
    expect(edges().map(edge => edge.sourceHandle)).toEqual(['second', 'else'])
    editor.undo()
    expect(editor.edges.size).toBe(3)
  })

  it('clears a Go to whose target is removed', () => {
    const { editor } = setup()
    const target = editor.add('wait', { x: 0, y: 0 })
    const goTo = editor.add('goTo', { x: 0, y: 0 })
    editor.update(goTo, 'Edit', node => ({ ...node, target: { nodeId: target, handleId: 'in' } }) as NodeOf<'goTo'>)
    editor.remove([target])
    expect((editor.nodes.get(goTo) as NodeOf<'goTo'>).target).toBeUndefined()
    editor.undo()
    expect((editor.nodes.get(goTo) as NodeOf<'goTo'>).target?.nodeId).toBe(target)
  })
})

describe('copies', () => {
  it('gives new ids and keeps only the wires between the copied nodes', () => {
    const { editor, wire, edges } = setup()
    const [a, b, c] = [0, 1, 2].map(x => editor.add('wait', { x, y: 0 })) as [string, string, string]
    wire(a, b)
    wire(b, c)

    const fragment = fragmentFromText(fragmentToText(editor.copy([a, b])))!
    const [copyA, copyB] = editor.paste(fragment, { x: 100, y: 0 })
    expect(new Set([a, b, c, copyA, copyB]).size).toBe(5)
    expect(editor.nodes.get(copyB!)?.position).toEqual({ x: 101, y: 0 })
    expect(edges().slice(2)).toMatchObject([{ source: copyA, target: copyB }])

    editor.undo()
    expect(editor.nodes.size).toBe(3)
    expect(editor.edges.size).toBe(2)
  })

  it('points a copied Go to at the copied node', () => {
    const { editor } = setup()
    const target = editor.add('wait', { x: 0, y: 0 })
    const goTo = editor.add('goTo', { x: 0, y: 0 })
    editor.update(goTo, 'Edit', node => ({ ...node, target: { nodeId: target, handleId: 'in' } }) as NodeOf<'goTo'>)

    const [newTarget, newGoTo] = editor.duplicate([target, goTo], { x: 0, y: 0 })
    expect((editor.nodes.get(newGoTo!) as NodeOf<'goTo'>).target?.nodeId).toBe(newTarget)

    const [alone] = editor.duplicate([goTo], { x: 0, y: 0 })
    expect((editor.nodes.get(alone!) as NodeOf<'goTo'>).target?.nodeId).toBe(target)

    const elsewhere = setup().editor
    const [pasted] = elsewhere.paste(editor.copy([goTo]), { x: 0, y: 0 })
    expect((elsewhere.nodes.get(pasted!) as NodeOf<'goTo'>).target).toBeUndefined()
  })

  it('ignores a clipboard that is not ours', () => {
    expect(fragmentFromText('hello')).toBeNull()
    expect(fragmentFromText('"rout/nodes"')).toBeNull()
    expect(fragmentFromText('{"format":"rout/nodes","nodes":[{"id":"a","kind":"nope"}],"edges":[]}')).toBeNull()
  })
})

describe('turning nodes on and off', () => {
  it('turns a mixed selection off first, then on, and skips comments', () => {
    const { editor } = setup()
    const a = editor.add('click', { x: 0, y: 0 })
    const b = editor.add('wait', { x: 0, y: 0 })
    const comment = editor.add('comment', { x: 0, y: 0 })
    const enabled = () => [a, b, comment].map(id => editor.nodes.get(id)?.enabled)

    editor.toggleEnabled([a])
    editor.toggleEnabled([a, b, comment])
    expect(enabled()).toEqual([false, false, true])
    editor.toggleEnabled([a, b, comment])
    expect(enabled()).toEqual([true, true, true])
  })
})

describe('saving', () => {
  it('saves once, 500 ms after the last change', async () => {
    const { editor } = setup()
    editor.add('click', { x: 0, y: 0 })
    await vi.advanceTimersByTimeAsync(400)
    editor.add('click', { x: 0, y: 0 })
    await vi.advanceTimersByTimeAsync(400)
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.lastCall![0].nodes).toHaveLength(2)
  })

  it('flushes at once, and only when something changed', async () => {
    const { editor } = setup()
    await editor.flush()
    expect(save).not.toHaveBeenCalled()
    editor.add('click', { x: 0, y: 0 })
    await editor.flush()
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledOnce()
  })

  it('keeps a failed save for the next try', async () => {
    const { editor } = setup()
    save.mockRejectedValueOnce(new Error('disk full'))
    editor.add('click', { x: 0, y: 0 })
    await editor.flush()
    expect(editor.saveError).toBe('disk full')
    await editor.flush()
    expect(save).toHaveBeenCalledTimes(2)
    expect(editor.saveError).toBeNull()
  })
})

describe('registry', () => {
  it('gives every kind defaults that survive saving', () => {
    for (const kind of NODE_KINDS) {
      const node = createNode(kind, { x: 0, y: 0 })
      expect(JSON.parse(JSON.stringify(node))).toEqual(node)
      const ids = nodeOutputs(node).map(output => output.id)
      expect(new Set(ids).size).toBe(ids.length)
    }
  })

  it('names the outputs of If and Switch', () => {
    const node = createNode('if', { x: 0, y: 0 }) as NodeOf<'if'>
    const compare = { kind: 'compare', left: { kind: 'draft', text: '$health' }, operator: '<', right: { kind: 'draft', text: '30' }, matchCase: false } as const
    node.branches = [
      { id: 'a', label: 'Critical', condition: emptyCondition() },
      { id: 'b', condition: compare },
      { id: 'c', condition: { kind: 'group', match: 'all', conditions: [compare, compare] } }
    ]
    expect(nodeOutputs(node).map(output => output.label)).toEqual(['Critical', '$health < 30', 'Condition 3', 'Else'])

    const choice = createNode('switch', { x: 0, y: 0 })
    expect(nodeOutputs(choice).map(output => output.label)).toEqual(['Case 1', 'Default'])
  })
})

describe('adding from a dropped wire', () => {
  it('adds the node and its wire as one step, from either end', () => {
    const { editor, edges } = setup()
    const wait = editor.add('wait', { x: 0, y: 0 })
    const next = editor.add('click', { x: 300, y: 0 }, { type: 'source', nodeId: wait, handleId: 'out' })
    const before = editor.add('triggerKey', { x: -300, y: 0 }, { type: 'target', nodeId: wait, handleId: 'in' })
    expect(edges()).toMatchObject([{ source: wait, target: next }, { source: before, target: wait }])

    editor.undo()
    expect(editor.nodes.has(before)).toBe(false)
    expect(editor.edges.size).toBe(1)
  })

  it('replaces the wire an output already had', () => {
    const { editor, edges } = setup()
    const wait = editor.add('wait', { x: 0, y: 0 })
    const from = { type: 'source' as const, nodeId: wait, handleId: 'out' }
    editor.add('click', { x: 300, y: 0 }, from)
    const second = editor.add('click', { x: 300, y: 200 }, from)
    expect(edges()).toMatchObject([{ source: wait, target: second }])
  })

  it('takes the place of a wire, from either end, in one step', () => {
    for (const type of ['source', 'target'] as const) {
      const { editor, wire, edges } = setup()
      const a = editor.add('wait', { x: 0, y: 0 })
      const b = editor.add('wait', { x: 300, y: 0 })
      wire(a, b)
      const old = edges()[0]!
      const from = type === 'source' ? { type, nodeId: a, handleId: 'out' } : { type, nodeId: b, handleId: 'in' }
      const added = editor.add('click', { x: 300, y: 200 }, from, old.id)
      expect(edges()).toHaveLength(1)
      expect(edges()).toMatchObject([type === 'source' ? { source: a, target: added } : { source: added, target: b }])

      editor.undo()
      expect(edges()).toEqual([old])
      expect(editor.nodes.has(added)).toBe(false)
    }
  })
})

describe('the settings of a space', () => {
  const stellaris = [{ exe: { compare: 'equals' as const, text: 'stellaris.exe', matchCase: false } }]

  it('saves and undoes them like any other edit', async () => {
    const { editor } = setup()
    const titles = [{ compare: 'contains' as const, text: 'Error', matchCase: false }]
    editor.setOnlyIn(stellaris)
    editor.setOverrides({ clickRegion: draft('[0, 0, 5, 5]') })
    editor.setOverrides({ unexpectedWindow: { mode: 'deny', titles } })
    await editor.flush()
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({
      onlyIn: stellaris,
      overrides: { clickRegion: draft('[0, 0, 5, 5]'), unexpectedWindow: { mode: 'deny', titles } }
    }))

    editor.undo()
    expect(editor.overrides).toEqual({ clickRegion: draft('[0, 0, 5, 5]') })
    editor.undo()
    editor.undo()
    // Exactly like a space from before there were settings.
    expect(editor.toGraph()).toEqual(emptyGraph())
    editor.redo()
    expect(editor.onlyIn).toEqual(stellaris)
  })

  it('leaves nothing behind when all of them are off', () => {
    const { editor } = setup({ ...emptyGraph(), onlyIn: stellaris, overrides: { clickRegion: draft('') } })
    editor.setOnlyIn([])
    editor.setOverrides({ clickRegion: undefined })
    expect(editor.toGraph()).toEqual(emptyGraph())
  })

  it('makes one step of typing', () => {
    const { editor } = setup()
    for (const text of ['[', '[1', '[1,']) editor.setOverrides({ clickRegion: draft(text) }, { mergeKey: 'clickRegion' })
    editor.undo()
    expect(editor.overrides).toEqual({})
    expect(editor.canUndo).toBe(false)
  })
})
