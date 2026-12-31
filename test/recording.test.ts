import { describe, expect, it, vi } from 'vitest'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { applyEdit, detailsState } from '~/lib/details'
import { definitionOf, nodeTitle } from '~/lib/nodes/registry'
import { nodeProblems } from '~/lib/nodes/validation'
import { recordedNodes, type RecordedEvent, type Recording } from '~/lib/recording/nodes'
import { pathOf, pathText } from '~/lib/recording/paths'
import { isMoving, pathView } from '~/lib/recording/view'
import { emptyGraph } from '~/lib/spaces/store'
import type { CanvasNode, NodeOf } from '~/types/space'

const ALL = { mousePaths: true, keyHoldTimes: true, keyDelays: true, pauses: true }
const NONE = { mousePaths: false, keyHoldTimes: false, keyDelays: false, pauses: false }

const none = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }
type Held = Partial<typeof none>
const at = (time: number, x = 0, y = 0, held: Held = {}) => ({ time, x, y, ...none, ...held })

function key(name: string, start: number, end: number, held: Held = {}, x = 0): RecordedEvent[] {
  const code = /^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : ''
  return [true, false].map(down => ({ ...at(down ? start : end, x, 0, held), kind: 'key', key: name, code, down }))
}
function press(start: number, end: number, from: [number, number], to = from, held: Held = {}, button: 'left' | 'right' = 'left'): RecordedEvent[] {
  return [{ ...at(start, ...from, held), kind: 'button', button, down: true }, { ...at(end, ...to, held), kind: 'button', button, down: false }]
}
const move = (time: number, x: number, y = 0): RecordedEvent => ({ ...at(time, x, y), kind: 'move' })
const wheel = (time: number, up: number, right = 0): RecordedEvent => ({ ...at(time), kind: 'wheel', up, right })

function record(events: RecordedEvent[], keeps = ALL, more: Partial<Recording> = {}) {
  return recordedNodes({ events: events.toSorted((a, b) => a.time - b.time), windows: [], screens: [], stoppedOnBar: false, ...more }, keeps)
}

// `Click left at position(1, 2)`
const line = (node: CanvasNode) => `${node.kind} ${definitionOf(node.kind).summary(node, { variableName: () => '', nodeTitle: () => '', functionOf: () => undefined })}`.trim()
const lines = (...args: Parameters<typeof record>) => record(...args).nodes.map(line)

describe('clicks', () => {
  it('counts a double-click, and keeps a long press', () => {
    const { nodes } = record([...press(0, 80, [10, 20]), ...press(200, 280, [11, 20]), ...press(2000, 2900, [10, 20], undefined, { ctrlKey: true }, 'right')])
    expect(nodes).toMatchObject([
      { kind: 'click', button: 'left', count: { text: '2' }, at: { text: 'position(10, 20, \'desktop\')' } },
      { kind: 'wait', ms: { text: '1720' } },
      { kind: 'click', button: 'right', count: { text: '1' }, modifiers: ['ctrl'], holdMs: { text: '900' } }
    ])
    expect(nodes[0]).not.toHaveProperty('holdMs')
  })

  it('keeps clicks apart that are elsewhere or later', () => {
    expect(lines([...press(0, 50, [0, 0]), ...press(100, 150, [50, 0]), ...press(900, 950, [50, 0])], NONE)).toHaveLength(3)
  })

  it('turns movement with the button down into a drag', () => {
    const { nodes, paths } = record([...press(0, 100, [0, 0], [100, 0]), move(50, 50, 30)])
    expect(nodes).toMatchObject([{ kind: 'drag', motion: 'path', pathId: paths[0]!.id, from: { text: 'position(0, 0, \'desktop\')' }, to: { text: 'position(100, 0, \'desktop\')' } }])
    expect(paths).toHaveLength(1)
    expect(record([...press(0, 100, [0, 0], [100, 0])], NONE)).toMatchObject({ nodes: [{ motion: 'jump' }], paths: [] })
  })

  it('ignores a shaking hand', () => {
    expect(record([...press(0, 100, [0, 0]), move(50, 2)]).nodes).toMatchObject([{ kind: 'click' }])
  })
})

describe('movement', () => {
  it('ends where the mouse rests', () => {
    const { nodes, paths } = record([move(0, 0), move(100, 50), move(1000, 60), move(1100, 200)])
    expect(nodes.map(({ kind }) => kind)).toEqual(['moveMouse', 'wait', 'moveMouse'])
    expect(paths).toHaveLength(2)
  })

  it('is left out without paths, and its time becomes a wait', () => {
    const events = [...press(0, 50, [0, 0]), move(100, 50), move(500, 400), ...press(550, 600, [400, 0])]
    expect(record(events, { ...ALL, mousePaths: false }).nodes.map(({ kind }) => kind)).toEqual(['click', 'wait', 'click'])
  })

  it('leaves out the way to the Stop button', () => {
    const events = [...press(0, 50, [0, 0]), move(100, 50), move(200, 400)]
    expect(record(events).nodes.at(-1)!.kind).toBe('moveMouse')
    expect(record(events, ALL, { stoppedOnBar: true }).nodes.map(({ kind }) => kind)).toEqual(['click'])
  })
})

describe('scrolling', () => {
  it('joins turns in the same direction', () => {
    expect(lines([wheel(0, -1), wheel(100, -1), wheel(200, 2), wheel(300, 0, 0.4)], NONE).map(text => text.replace(/ position.*| at.*/, '')))
      .toEqual(['scroll down 2', 'scroll up 2', 'scroll right 1'])
  })
})

describe('keys', () => {
  it('joins keys after each other, with the times of each', () => {
    const { nodes } = record([...key('a', 0, 60), ...key('b', 100, 180), ...key('Enter', 300, 350)])
    expect(nodes).toMatchObject([{ kind: 'pressKeys', mode: 'press', keys: 'ab<CR>' }])
    expect((nodes[0] as NodeOf<'pressKeys'>).timings).toEqual([{ holdMs: 60, gapMs: 40 }, { holdMs: 80, gapMs: 120 }, { holdMs: 50, gapMs: 0 }])
  })

  it('takes a small overlap as fast typing', () => {
    const { nodes } = record([...key('a', 0, 120), ...key('b', 80, 200)])
    expect(nodes).toMatchObject([{ keys: 'ab', timings: [{ holdMs: 80, gapMs: 0 }, { holdMs: 120, gapMs: 0 }] }])
  })

  it('keeps only the times that are asked for', () => {
    const events = [...key('a', 0, 60), ...key('b', 100, 180)]
    expect(record(events, { ...ALL, keyDelays: false }).nodes).toMatchObject([{ timings: [{ holdMs: 60 }, { holdMs: 80 }] }])
    expect(record(events, NONE).nodes[0]).not.toHaveProperty('timings')
  })

  it('starts a new node after a pause', () => {
    const events = [...key('a', 0, 50), ...key('b', 1500, 1550)]
    expect(lines(events)).toEqual(['pressKeys a', 'wait 1450 ms', 'pressKeys b'])
    expect(lines(events, { ...ALL, pauses: false })).toEqual(['pressKeys a', 'pressKeys b'])
  })

  it('holds a key down while something else happens', () => {
    const click = press(400, 450, [5, 5])
    expect(lines([...key('w', 0, 1000), ...click], NONE).map(text => text.split(' at ')[0])).toEqual(['pressKeys w down', expect.stringMatching(/^click/), 'pressKeys w up'])
    expect(lines([...key('w', 0, 1000), ...key('a', 200, 500)], NONE)).toEqual(['pressKeys w down', 'pressKeys a', 'pressKeys w up'])
    expect(record([...key('w', 0, 1000), move(100, 0), move(300, 200)]).nodes.map(({ kind }) => kind)).toEqual(['pressKeys', 'wait', 'moveMouse', 'wait', 'pressKeys'])
  })

  it('holds a button down while a key is pressed', () => {
    const { nodes } = record([...press(0, 1000, [0, 0], [80, 0]), ...key('r', 300, 350)], NONE)
    expect(nodes).toMatchObject([{ kind: 'click', mode: 'down' }, { kind: 'pressKeys', keys: 'r' }, { kind: 'click', mode: 'up', at: { text: 'position(80, 0, \'desktop\')' } }])
  })

  it('writes modifiers with what they are held for', () => {
    const ctrl = { ctrlKey: true }
    const events = [...key('Control', 0, 300, ctrl), ...key('s', 100, 150, ctrl), ...key('Shift', 400, 600, { shiftKey: true }), ...key('G', 450, 500, { shiftKey: true })]
    expect(record(events, NONE)).toMatchObject({ nodes: [{ keys: '<C-s>G' }], skipped: 0 })
  })

  it('counts what it can\'t write down', () => {
    expect(record([...key('Shift', 0, 500, { shiftKey: true }), ...key('Unidentified', 600, 650)])).toEqual({ nodes: [], paths: [], skipped: 2 })
  })

  it('ignores a key that went down before', () => {
    expect(record(key('a', 0, 50).slice(1)).nodes).toEqual([])
    // And ends one that is still down.
    expect(record([...key('a', 0, 50).slice(0, 1), move(20, 0)], NONE).nodes).toHaveLength(1)
  })
})

describe('places', () => {
  const windows = [{ time: 0, area: { left: 100, top: 100, right: 500, bottom: 500 } }, { time: 1000, area: null }]

  it('are measured from the window that had the focus', () => {
    const events = [...press(100, 150, [120, 130]), ...press(300, 350, [600, 0]), ...press(1100, 1150, [120, 130])]
    expect(record(events, NONE, { windows }).nodes.map(node => (node as NodeOf<'click'>).at)).toMatchObject([
      { text: 'position(20, 30)' }, { text: 'position(600, 0, \'desktop\')' }, { text: 'position(120, 130, \'desktop\')' }
    ])
  })

  it('apply to a whole path', () => {
    const { paths } = record([move(0, 110, 110), move(4, 600, 110)], ALL, { windows })
    expect(paths).toMatchObject([{ origin: { kind: 'window' }, rate: 500, points: '10,10,255,10,500,10' }])
  })
})

describe('paths', () => {
  it('has a point every 2 ms, and ends where the mouse did', () => {
    const path = pathOf([{ time: 5, x: 0, y: 0 }, { time: 9, x: 10, y: 20 }, { time: 14, x: 10, y: 20 }, { time: 15, x: 99, y: 1 }], { x: 0, y: 0 }, { kind: 'desktop' })
    expect(path.points).toBe('0,0,5,10,10,20,10,20,10,20,99,1')
    expect(pathOf([{ time: 0, x: 1, y: 1 }], { x: 0, y: 0 }, { kind: 'desktop' }).points).toBe('1,1')
  })

  it('says how long it is', () => {
    expect(pathText({ rate: 500, points: Array.from({ length: 501 }, (_, index) => `${index},0`).join() })).toBe('1.0 s, 500 px')
  })
})

describe('in the editor', () => {
  const recorded = () => record([...press(0, 100, [0, 0], [100, 0]), move(50, 50, 30), ...key('a', 600, 650)])

  function setup() {
    const saved: string[] = []
    const deletePaths = vi.fn(async () => {})
    const editor = useSpaceEditor(emptyGraph(), {
      save: async () => void saved.push('graph'),
      savePaths: async paths => void saved.push(`${paths.length} path`),
      deletePaths
    })
    return { editor, saved, deletePaths }
  }

  it('becomes one stack on the wire, as one step', () => {
    const { editor } = setup()
    const trigger = editor.add('triggerKey', { x: 0, y: 0 })
    const before = editor.toGraph()
    const { nodes, paths } = recorded()
    const ids = editor.addRecording(nodes, paths, { x: 50, y: 60 }, { type: 'source', nodeId: trigger, handleId: 'out' })
    expect(ids).toHaveLength(3)
    expect(nodes.flatMap(node => nodeProblems(node, []))).toEqual([])
    expect([...editor.edges.values()].map(({ source, target, stacked }) => [source, target, !!stacked]).toSorted()).toEqual([
      [trigger, ids[0], false], [ids[0], ids[1], true], [ids[1], ids[2], true]
    ].toSorted())
    expect(editor.positions.get(ids[0]!)).toEqual({ x: 50, y: 60 })
    editor.undo()
    expect(editor.toGraph()).toEqual(before)
  })

  it('saves paths before the nodes, and deletes unused ones when closing', async () => {
    const { editor, saved, deletePaths } = setup()
    const { nodes, paths } = recorded()
    const ids = editor.addRecording(nodes, paths, { x: 0, y: 0 })
    await editor.close()
    expect(saved).toEqual(['1 path', 'graph'])
    expect(deletePaths).not.toHaveBeenCalled()
    expect(detailsState(editor, ids[0]!).path).toMatch(/^0\.1 s/)
    editor.remove(ids)
    await editor.close()
    expect(deletePaths).toHaveBeenCalledWith([paths[0]!.id])
  })

  it('leaves the path behind when pasted into another space', () => {
    const { editor } = setup()
    const { nodes, paths } = recorded()
    const ids = editor.addRecording(nodes, paths, { x: 0, y: 0 })
    const fragment = editor.copy(ids)
    const [same] = editor.paste(fragment, { x: 0, y: 0 })
    expect(editor.nodes.get(same!)).toMatchObject({ motion: 'path', pathId: paths[0]!.id })
    const other = setup().editor
    const [id] = other.paste(fragment, { x: 0, y: 0 })
    const pasted = other.nodes.get(id!)!
    expect(pasted).toMatchObject({ kind: 'drag', motion: 'jump' })
    expect(pasted).not.toHaveProperty('pathId')
    expect(nodeTitle(pasted)).toBe('Drag')
  })

  it('shows what fits the motion', () => {
    const drag = recorded().nodes[0]!
    const shown = (node: CanvasNode) => definitionOf('drag').fields.filter(field => field.when?.(node) ?? true).map(({ path }) => path)
    expect(line(drag)).toBe('drag along a recorded path')
    expect(shown(drag)).toEqual(['button', 'modifiers', 'motion', 'pathId', 'pathFromCursor'])
    expect(shown({ ...drag, motion: 'jump' } as CanvasNode)).toEqual(['button', 'from', 'to', 'modifiers', 'motion', 'pathId'])
  })

  it('removes recorded times as one step with the keys', () => {
    const { editor } = setup()
    const { nodes, paths } = recorded()
    const id = editor.addRecording(nodes, paths, { x: 0, y: 0 })[2]!
    applyEdit(editor, { type: 'fields', id, values: [{ path: 'keys', value: 'b' }, { path: 'timings', value: undefined }] })
    expect((editor.nodes.get(id) as NodeOf<'pressKeys'>).timings).toBeUndefined()
    editor.undo()
    expect(editor.nodes.get(id)).toMatchObject({ keys: 'a', timings: [{ holdMs: 50 }] })
  })
})

describe('showing a path', () => {
  const screens = [
    { name: 'main', left: 0, top: 0, width: 1000, height: 800 },
    { name: 'side', left: 1000, top: 0, width: 500, height: 400 }
  ]
  const windows = [{ time: 0, area: { left: 100, top: 100, right: 900, bottom: 700 } }]

  function shown(events: RecordedEvent[], change = {}, now = screens) {
    const { nodes, paths } = record(events, ALL, { windows, screens })
    const editor = useSpaceEditor(emptyGraph(), { save: async () => {} })
    const [id] = editor.addRecording(nodes, paths, { x: 0, y: 0 })
    const node = { ...editor.nodes.get(id!)!, ...change } as CanvasNode
    if (!isMoving(node)) throw new Error('It has no path')
    return pathView(node, editor, now)
  }

  it('puts it back on its screen, with the clicks after it', () => {
    const events = [move(0, 200, 200), move(100, 300, 200), ...press(200, 250, [300, 200]), ...press(900, 950, [950, 200])]
    const view = shown(events, {}, [])
    expect(view).toMatchObject({ frame: { left: 0, top: 0, width: 1000, height: 800 }, clicks: [{ x: 300, y: 200 }, { x: 950, y: 200 }] })
    expect(typeof view !== 'string' && [view.line[0], view.line.at(-1)]).toEqual([{ x: 200, y: 200 }, { x: 300, y: 200 }])
  })

  it('covers every screen it crosses, and marks where a drag starts', () => {
    expect(shown([...press(0, 100, [200, 200], [1200, 200])])).toMatchObject({ frame: { left: 0, top: 0, width: 1500, height: 800 }, clicks: [{ x: 200, y: 200 }] })
  })

  it('shows the points of other motions, when they are known', () => {
    const events = [move(0, 200, 200), move(100, 300, 200)]
    const to = (text: string) => ({ motion: 'jump', pathId: undefined, to: { kind: 'draft', text } })
    expect(shown(events, to('position(10, 20, \'side\')'))).toEqual({ frame: { left: 1000, top: 0, width: 500, height: 400 }, line: [{ x: 1010, y: 20 }], clicks: [] })
    expect(shown(events, to('position(10, 20)'))).toMatchObject({ line: [{ x: 10, y: 20 }], note: expect.any(String) })
    expect(shown(events, to('$target'))).toEqual(expect.any(String))
    expect(shown(events, { pathId: 'gone' })).toBe('This path was deleted')
  })
})
