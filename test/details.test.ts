import { describe, expect, it, vi } from 'vitest'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { applyEdit, detailsState } from '~/lib/details'
import { getPath, setPath } from '~/lib/editor/paths'
import { definitionOf } from '~/lib/nodes/registry'
import { draft, emptyCondition } from '~/lib/nodes/values'
import { emptyGraph } from '~/lib/spaces/store'
import type { NodeKind, NodeOf } from '~/types/space'

const at = { x: 0, y: 0 }

function setup() {
  return useSpaceEditor(emptyGraph(), { save: vi.fn().mockResolvedValue(undefined) })
}

describe('paths', () => {
  it('changes a copy and leaves the rest alone', () => {
    const source = { list: [{ a: 1 }, { a: 2 }], other: { b: 3 } }
    const changed = setPath(source, 'list.1.a', 5)
    expect(getPath(changed, 'list.1.a')).toBe(5)
    expect(Array.isArray(changed.list)).toBe(true)
    expect(source.list[1]!.a).toBe(2)
    expect(changed.other).toBe(source.other)
  })

  it('creates missing parts, and removes with undefined', () => {
    expect(setPath({}, 'a.b', 1)).toEqual({ a: { b: 1 } })
    expect(setPath({ a: 1, b: 2 }, 'a', undefined)).toEqual({ b: 2 })
  })
})

describe('editing a node', () => {
  it('makes typing in a field one step, until it loses focus', () => {
    const editor = setup()
    const id = editor.add('wait', at)
    const type = (text: string) => applyEdit(editor, { type: 'field', id, path: 'ms', value: draft(text), typing: true })
    type('1')
    type('10')
    applyEdit(editor, { type: 'seal' })
    type('100')

    const ms = () => (editor.nodes.get(id) as NodeOf<'wait'>).ms
    editor.undo()
    expect(ms()).toEqual(draft('10'))
    editor.undo()
    expect(ms()).toEqual(draft('500'))
  })

  it('keeps the other wires when a branch goes', () => {
    const editor = setup()
    const id = editor.add('if', at)
    const first = (editor.nodes.get(id) as NodeOf<'if'>).branches[0]!
    const second = { id: 'second', condition: emptyCondition() }
    applyEdit(editor, { type: 'field', id, path: 'branches', value: [first, second] })
    for (const handleId of [first.id, 'second', 'else']) editor.add('wait', at, { type: 'source', nodeId: id, handleId })
    expect(editor.edges.size).toBe(3)

    applyEdit(editor, { type: 'field', id, path: 'branches', value: [second] })
    expect([...editor.edges.values()].map(edge => edge.sourceHandle)).toEqual(['second', 'else'])
    editor.undo()
    expect(editor.edges.size).toBe(3)
  })
})

describe('variables', () => {
  it('adds, changes and removes them, with undo', () => {
    const editor = setup()
    applyEdit(editor, { type: 'addVariable' })
    applyEdit(editor, { type: 'addVariable' })
    const [first, second] = [...editor.variables.values()]
    expect([first!.name, second!.name]).toEqual(['variable1', 'variable2'])

    applyEdit(editor, { type: 'variable', id: first!.id, change: { type: 'number', initial: 0 } })
    applyEdit(editor, { type: 'removeVariable', id: first!.id })
    expect(editor.variables.size).toBe(1)
    editor.undo()
    expect(editor.variables.get(first!.id)).toMatchObject({ type: 'number', initial: 0 })
  })
})

describe('creating a variable from a node', () => {
  it('makes and picks it as one step', () => {
    const editor = setup()
    const id = editor.add('setVariable', at)
    applyEdit(editor, { type: 'createVariable', id, path: 'variableId', name: 'var_1', valueType: 'number' })
    const [variable] = [...editor.variables.values()]
    expect(variable).toMatchObject({ name: 'var_1', type: 'number', initial: 0 })
    expect((editor.nodes.get(id) as NodeOf<'setVariable'>).variableId).toBe(variable!.id)

    editor.undo()
    expect(editor.variables.size).toBe(0)
    expect((editor.nodes.get(id) as NodeOf<'setVariable'>).variableId).toBeUndefined()
  })
})

describe('what the panel is given', () => {
  it('survives the trip to another window', () => {
    const editor = setup()
    const id = editor.add('click', at)
    applyEdit(editor, { type: 'addVariable' })
    const state = detailsState(editor, id)
    expect(state.node).toBe(editor.nodes.get(id))
    expect(detailsState(editor, 'gone').node).toBeNull()
    expect(JSON.parse(JSON.stringify(state))).toEqual(state)
  })

  it('knows whether a node is in front of a trigger', () => {
    const editor = setup()
    const [find, condition, key, after] = [editor.add('detectImage', at), editor.add('if', at), editor.add('triggerKey', at), editor.add('detectText', at)]
    const connect = (source: string, sourceHandle: string, target: string) => editor.connect({ source, sourceHandle, target, targetHandle: 'in' })
    connect(find, 'notFound', condition)
    expect(detailsState(editor, find).isGate).toBe(false)
    connect(condition, 'else', key)
    connect(key, 'out', after)
    expect([find, condition, after].map(id => detailsState(editor, id).isGate)).toEqual([true, false, false])
    editor.setOverrides({ capture: { image: 'duplication' } })
    expect([find, after].map(id => detailsState(editor, id).capture)).toEqual(['duplication', undefined])
  })

  it('lists where a Go to can continue', () => {
    const editor = setup()
    const wait = editor.add('wait', at)
    editor.add('comment', at)
    const goTo = editor.add('goTo', at)
    const { targets } = detailsState(editor, goTo)
    expect(targets).toEqual([{ nodeId: wait, handleId: 'in', label: 'Wait' }])
  })
})

describe('variable fields', () => {
  it('create a variable of the type that is saved in it', () => {
    const creates = (kind: NodeKind) => definitionOf(kind).fields.filter(field => field.input === 'variable').map(field => field.creates)
    expect(creates('detectImage')).toEqual(['position'])
    expect(creates('detectPixel')).toEqual(['position'])
    expect(creates('detectText')).toEqual(['text', 'position'])
    expect(creates('runCommand')).toEqual(['text'])
    // Follows the value.
    expect(creates('setVariable')).toEqual([undefined])
  })
})

describe('choices', () => {
  it('shows the mouse buttons side by side in the usual order', () => {
    const field = definitionOf('click').fields.find(field => field.path === 'button')!
    expect(field.options!.map(option => option.short ?? option.label)).toEqual(['Left', 'Right', 'Middle', 'MB4', 'MB5'])
  })
})
