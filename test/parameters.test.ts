import { beforeEach, describe, expect, it } from 'vitest'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { SCRIPT_SETTINGS } from '~/constants/script-settings'
import { analyze } from '~/lib/analyzer/analyze'
import { optimize } from '~/lib/analyzer/optimize'
import type { Program } from '~/lib/analyzer/program'
import { outlineOf } from '~/lib/analyzer/outline'
import { applyEdit, detailsState } from '~/lib/details'
import { suggest } from '~/lib/formula/suggest'
import { parameterFields } from '~/lib/nodes/registry'
import { draft, formulaText } from '~/lib/nodes/values'
import { readFile, toFile } from '~/lib/spaces/space-file'
import { emptyGraph } from '~/lib/spaces/store'
import { ahk } from '~/lib/translators/ahk'
import { scriptOf } from '~/lib/translators/space-script'
import type { NodeOf, Variable } from '~/types/space'
import { runEntry } from './run-program'

// Values that calls give to a function.

let editor: ReturnType<typeof useSpaceEditor>
let fn: string, inside: string, call: string, outside: string

const fnNode = (id = fn) => editor.nodes.get(id) as NodeOf<'function'>
const callNode = (id = call) => editor.nodes.get(id) as NodeOf<'functionCall'>
const message = (id: string) => formulaText((editor.nodes.get(id) as NodeOf<'log'>).message)
const setMessage = (id: string, text: string) => applyEdit(editor, { type: 'field', id, path: 'message', value: draft(text) })
const give = (parameterId: string, text: string) => applyEdit(editor, { type: 'field', id: call, path: `values.${parameterId}`, value: draft(text) })

function addParameter(change: Partial<Variable> = {}, functionId = fn): string {
  applyEdit(editor, { type: 'addVariable', functionId })
  const { id } = fnNode(functionId).parameters!.at(-1)!
  applyEdit(editor, { type: 'variable', id, change })
  return id
}
const graph = () => ({ ...emptyGraph(), nodes: [...editor.nodes.values()], edges: [...editor.edges.values()], variables: [...editor.variables.values()] })
const errors = () => analyze(graph()).problems.filter(({ severity }) => severity === 'error').map(({ message }) => message)
const translation = () => {
  const script = scriptOf({ space: { id: 'a', name: 'A' }, graph: graph(), paths: [] })
  if (!script.translation) throw new Error(script.errors.map(({ message }) => message).join())
  return script.translation
}

// key > call, and in > inside in the function.
beforeEach(() => {
  editor = useSpaceEditor(emptyGraph(), { save: async () => {} })
  fn = editor.add('function', { x: 0, y: 500 })
  inside = editor.add('log', { x: 100, y: 560 }, undefined, undefined, fn)
  outside = editor.add('log', { x: 900, y: 0 })
  call = editor.add('functionCall', { x: 300, y: 0 }, undefined, undefined, undefined, fn)
  const key = editor.add('triggerKey', { x: 0, y: 0 })
  applyEdit(editor, { type: 'field', id: key, path: 'keys', value: '<F5>' })
  const point = fnNode().points[0]!.id
  editor.connect({ source: key, sourceHandle: 'out', target: call, targetHandle: point })
  editor.connect({ source: fn, sourceHandle: point, target: inside, targetHandle: 'in' })
  setMessage(inside, '\'in\'')
  setMessage(outside, '\'out\'')
})

describe('editing', () => {
  it('starts inside of the function', () => {
    expect(editor.nodes.get(inside)!.parentId).toBe(fn)
    expect(errors()).toEqual([])
  })

  it('renames a parameter in the formulas of its function only', () => {
    const id = addParameter({ name: 'target' })
    setMessage(inside, '$target')
    setMessage(outside, '$target')
    applyEdit(editor, { type: 'variable', id, change: { name: 'place' } })
    expect([message(inside), message(outside)]).toEqual(['$place', '$target'])
    editor.undo()
    expect([message(inside), fnNode().parameters![0]!.name]).toEqual(['$target', 'target'])
  })

  it('renames what a dictionary starts with too', () => {
    const lines = (text: string) => ({ type: 'dictionary' as const, initial: { kind: 'draft' as const, text } })
    applyEdit(editor, { type: 'addVariable' })
    applyEdit(editor, { type: 'addVariable' })
    const [n, stats] = [...editor.variables.values()]
    applyEdit(editor, { type: 'variable', id: n!.id, change: { name: 'n' } })
    applyEdit(editor, { type: 'variable', id: stats!.id, change: lines('\'a\': $n') })
    const target = addParameter({ name: 'target' })
    addParameter({ name: 'options', ...lines('$target: $n') })
    applyEdit(editor, { type: 'variable', id: n!.id, change: { name: 'm' } })
    applyEdit(editor, { type: 'variable', id: target, change: { name: 'place' } })
    expect(editor.variables.get(stats!.id)!.initial).toEqual(lines('\'a\': $m').initial)
    expect(fnNode().parameters!.at(-1)!.initial).toEqual(lines('$place: $m').initial)
    editor.undo()
    editor.undo()
    expect(editor.variables.get(stats!.id)!.initial).toEqual(lines('\'a\': $n').initial)
    expect(fnNode().parameters!.at(-1)!.initial).toEqual(lines('$target: $n').initial)
  })

  it('takes its value off every call when it goes, and undo brings both back', () => {
    const [id, other] = [addParameter({ name: 'a' }), addParameter({ name: 'b' })]
    give(id, '\'x\'')
    give(other, '\'y\'')
    applyEdit(editor, { type: 'removeVariable', id })
    expect(fnNode().parameters!.map(({ name }) => name)).toEqual(['b'])
    expect(Object.keys(callNode().values!)).toEqual([other])
    editor.undo()
    expect(Object.keys(callNode().values!)).toEqual([id, other])
  })

  it('has no name twice', () => {
    applyEdit(editor, { type: 'addVariable' })
    addParameter()
    addParameter()
    expect(fnNode().parameters!.map(({ name }) => name)).toEqual(['parameter1', 'parameter2'])
    const parameter = fnNode().parameters![0]!
    applyEdit(editor, { type: 'variable', id: parameter.id, change: { name: 'variable1' } })
    expect(errors()).toEqual(['Parameter variable1: Another variable has this name'])
    applyEdit(editor, { type: 'variable', id: parameter.id, change: { name: 'parameter2' } })
    expect(new Set(errors())).toEqual(new Set(['Parameter parameter2: Another parameter has this name']))
  })

  it('keeps values with the same name when a call gets another function', () => {
    const other = editor.add('function', { x: 2000, y: 0 })
    give(addParameter({ name: 'same' }), '\'x\'')
    give(addParameter({ name: 'gone' }), '\'y\'')
    const same = addParameter({ name: 'same' }, other)
    applyEdit(editor, { type: 'setFunction', id: call, functionId: other })
    expect(callNode().values).toEqual({ [same]: draft('\'x\'') })
  })

  it('gives a copy its own parameters', () => {
    const id = addParameter({ name: 'target' })
    give(id, '\'x\'')
    const before = new Set(editor.nodes.keys())
    editor.duplicate([fn, call], { x: 50, y: 50 })
    const added = [...editor.nodes.values()].filter(node => !before.has(node.id))
    const copy = added.find(node => node.kind === 'function')!
    const copiedCall = added.find(node => node.kind === 'functionCall')!
    expect(copy.parameters![0]).toMatchObject({ name: 'target' })
    expect(copy.parameters![0]!.id).not.toBe(id)
    expect(copiedCall).toMatchObject({ functionId: copy.id, values: { [copy.parameters![0]!.id]: draft('\'x\'') } })
    expect(callNode().values).toEqual({ [id]: draft('\'x\'') })
  })
})

describe('the forms', () => {
  it('suggest it directly in the function, and nowhere else', () => {
    addParameter({ name: 'target', type: 'position', initial: { x: 1, y: 2, origin: { kind: 'window' } } })
    const names = (id: string) => suggest('$', 1, detailsState(editor, id).readable)?.items.map(({ label }) => label) ?? []
    expect(names(inside)).toEqual(['$target'])
    expect(names(outside)).toEqual([])
  })

  it('have a field of its type on a call, which shows what it starts with', () => {
    addParameter({ name: 'target', type: 'position', initial: { x: 1, y: 2, origin: { kind: 'desktop' } } })
    addParameter({ name: 'text', initial: 'hi' })
    expect(parameterFields(detailsState(editor, call).parameters)).toMatchObject([
      { label: 'target', input: 'position', placeholder: 'position(1, 2, \'desktop\')' }, { label: 'text', input: 'formula', placeholder: '\'hi\'' }
    ])
  })
})

describe('mistakes', () => {
  it('are values of another type, and parameters used outside', () => {
    const id = addParameter({ name: 'count', type: 'number', initial: 1 })
    give(id, '\'x\'')
    setMessage(outside, '$count')
    expect(errors()).toHaveLength(2)
    expect(errors()[0]).toMatch(/^count: /)
  })

  it('stop the space only when the function is used', () => {
    addParameter({ name: 'not valid' })
    expect(analyze(graph()).program).toBeUndefined()
    applyEdit(editor, { type: 'toggle', ids: [call] })
    expect(analyze(graph()).problems.find(({ code }) => code === 'variable')).toMatchObject({ nodeId: fn, counts: false })
  })
})

describe('the script', () => {
  it('hands a position over with the call, measured from the window', () => {
    const id = addParameter({ name: 'target', type: 'position', initial: { x: 1, y: 2, origin: { kind: 'window' } } })
    setMessage(inside, '$target')
    give(id, '[3, 4]')
    const { liveCode, about } = translation()
    expect(liveCode).toContain('{ p_target: RoutValue.Settled(flow.Show(1, RoutPosition(3, 4))) }')
    expect(about.join('\n')).toContain('message: (this, flow) => flow.parameters.p_target')
  })

  it('leaves out what is filled in, but the log still says it', () => {
    give(addParameter({ name: 'text' }), '\'x\'')
    setMessage(inside, '$text')
    const program = optimize(analyze(graph()).program!)
    expect(program.steps.find(({ action }) => action.kind === 'log')!.action).toMatchObject({ message: { kind: 'literal', value: 'x' } })
    const { code, liveCode, about } = translation()
    expect(code).not.toContain('p_text')
    expect(liveCode).toContain('{ p_text: flow.Show(1, "x") }')
    expect(about.join('\n')).toContain('$text')
  })

  it('gives a trigger in the function what its parameters start with', () => {
    addParameter({ name: 'count', type: 'list', initial: [1, 2] })
    setMessage(inside, '$count')
    const key = editor.add('triggerKey', { x: 50, y: 900 }, undefined, undefined, fn)
    applyEdit(editor, { type: 'field', id: key, path: 'keys', value: '<F6>' })
    editor.connect({ source: key, sourceHandle: 'out', target: inside, targetHandle: 'in' })
    const { program } = analyze(graph())
    const { code } = ahk.translate(program!, { space: { id: 'a', name: 'A' }, settings: SCRIPT_SETTINGS, titleOf: id => id, paths: new Map() })
    // Logs do nothing in this script, so only the program says that it's used.
    expect(program!.entries.map(({ values }) => !!values).toSorted()).toEqual([false, true])
    expect(code.match(/p_count: \[1, 2\]/g)).toHaveLength(2)
  })

  it('is readable in the program view', () => {
    give(addParameter({ name: 'target', type: 'position', initial: { x: 1, y: 2, origin: { kind: 'window' } } }), '[3, 4]')
    addParameter({ name: 'other', type: 'position', initial: { x: 1, y: 2, origin: { kind: 'window' } } })
    const lines = outlineOf(analyze(graph()).program!, editor.nodes, editor.summaryContext).flatMap(({ lines }) => lines)
    expect(lines.map(({ text }) => text)).toContain('$target: [3, 4], $other: position(1, 2)')
  })
})

describe('setting a parameter', () => {
  let id: string, set: string
  const setNode = (node = set) => editor.nodes.get(node) as NodeOf<'setVariable'>
  const logged = (program: Program) => runEntry(program, 0, { randoms: [0], app: '' }).filter(line => line.startsWith('log'))

  // in > inside > set > last, and the call again after itself.
  beforeEach(() => {
    id = addParameter({ name: 'count', type: 'number', initial: 1 })
    set = editor.add('setVariable', { x: 400, y: 560 }, undefined, undefined, fn)
    const last = editor.add('log', { x: 700, y: 560 }, undefined, undefined, fn)
    applyEdit(editor, { type: 'field', id: set, path: 'variableId', value: id })
    applyEdit(editor, { type: 'field', id: set, path: 'value', value: draft('$count + 1') })
    setMessage(inside, '$count')
    setMessage(last, '$count')
    editor.connect({ source: inside, sourceHandle: 'out', target: set, targetHandle: 'in' })
    editor.connect({ source: set, sourceHandle: 'out', target: last, targetHandle: 'in' })
  })

  it('works in its function only, with its own type', () => {
    expect(errors()).toEqual([])
    applyEdit(editor, { type: 'field', id: set, path: 'value', value: draft('\'a\'') })
    expect(errors()).toEqual(['Value: This gives text, not a number'])
    applyEdit(editor, { type: 'field', id: set, path: 'value', value: draft('1') })
    editor.leaveGroup([set])
    expect(errors().join()).toContain('belongs to another function')
  })

  it('changes it, also after optimizing', () => {
    const { program } = analyze(graph())
    expect(logged(program!)).toEqual(['log 1', 'log 2'])
    expect(logged(optimize(program!))).toEqual(['log 1', 'log 2'])
  })

  it('sets it for this call in the script', () => {
    const { code, liveCode, about } = translation()
    expect(code).toContain('{ p_count: 1 }')
    expect(code).toContain('flow.parameters.p_count := flow.parameters.p_count + 1')
    expect(liveCode).toContain('flow.parameters.p_count := ')
    expect(about.join('\n')).toContain('saves: "count", value: "p_count", isParameter: true')
  })

  it('is given by calls even when it is only set', () => {
    setMessage(inside, '1')
    applyEdit(editor, { type: 'field', id: set, path: 'value', value: draft('5') })
    expect(translation().code).toContain('{ p_count: 1 }')
  })

  it('works for what nodes save', () => {
    const text = addParameter({ name: 'text' })
    const last = editor.add('log', { x: 1000, y: 560 }, undefined, undefined, fn)
    const read = editor.add('readFile', { x: 100, y: 900 }, undefined, undefined, fn)
    applyEdit(editor, { type: 'fields', id: read, values: [{ path: 'path', value: draft('\'a.txt\'') }, { path: 'saveTo', value: id }] })
    editor.connect({ source: inside, sourceHandle: 'out', target: read, targetHandle: 'in' })
    editor.connect({ source: read, sourceHandle: 'out', target: last, targetHandle: 'in' })
    setMessage(last, '$text')
    expect(errors().join()).toContain('This needs a variable that holds text, but $count holds a number')

    applyEdit(editor, { type: 'field', id: read, path: 'saveTo', value: text })
    expect(errors()).toEqual([])
    const { program } = analyze(graph())
    expect(optimize(program!).steps.find(({ id }) => id === last)!.action).toMatchObject({ message: { kind: 'variable', variableId: text } })
    expect(translation().code).toContain('flow.parameters.p_text := RoutFile')

    const failed = editor.add('log', { x: 1000, y: 900 }, undefined, undefined, fn)
    editor.connect({ source: read, sourceHandle: 'failed', target: failed, targetHandle: 'in' })
    setMessage(failed, '\'no\'')
    expect(translation().code).toContain('flow.parameters.p_text := flow.result')
  })

  it('works for what is found on the screen', () => {
    const [text, place] = [addParameter({ name: 'text' }), addParameter({ name: 'place', type: 'position', initial: { x: 1, y: 2, origin: { kind: 'window' } } })]
    const find = editor.add('detectText', { x: 100, y: 900 }, undefined, undefined, fn)
    applyEdit(editor, { type: 'fields', id: find, values: [{ path: 'saveTextTo', value: text }, { path: 'savePositionTo', value: place }] })
    editor.connect({ source: inside, sourceHandle: 'out', target: find, targetHandle: 'in' })
    const { code } = translation()
    expect(code).toContain('flow.parameters.p_text := found.text')
    expect(code).toContain('flow.parameters.p_place := found.at')

    const before = new Set(editor.nodes.keys())
    editor.duplicate([fn], { x: 0, y: 900 })
    const added = [...editor.nodes.values()].filter(node => !before.has(node.id))
    const [, copiedText, copiedPlace] = added.find(node => node.kind === 'function')!.parameters!
    expect(added.find(node => node.kind === 'detectText')).toMatchObject({ saveTextTo: copiedText!.id, savePositionTo: copiedPlace!.id })
  })

  it('follows a copy of the function', () => {
    const before = new Set(editor.nodes.keys())
    editor.duplicate([fn], { x: 0, y: 900 })
    const added = [...editor.nodes.values()].filter(node => !before.has(node.id))
    const copy = added.find(node => node.kind === 'function')!
    const copied = added.find(node => node.kind === 'setVariable')!
    expect(copied.variableId).toBe(copy.parameters![0]!.id)
    expect(setNode().variableId).toBe(id)
  })
})

it('comes along in a file', async () => {
  give(addParameter({ name: 'target', type: 'position', initial: { x: 1, y: 2, origin: { kind: 'window' } } }), '[3, 4]')
  const space = { id: crypto.randomUUID(), name: 'A', versions: [crypto.randomUUID()], graph: graph(), screenshots: [], paths: [] }
  const file = readFile(JSON.stringify(await toFile(space, async () => '')))
  expect(file.space.graph.nodes).toEqual(graph().nodes)
})
