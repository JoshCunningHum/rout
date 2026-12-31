import { describe, expect, it } from 'vitest'
import { createNode } from '~/lib/nodes/registry'
import { draft } from '~/lib/nodes/values'
import { bannerOf, reasonOf, type SpaceStatus } from '~/lib/running'
import { liveScript, scriptOf } from '~/lib/translators/space-script'
import { emptyGraph } from '~/lib/spaces/store'
import type { CanvasNode, NodeKind, SpaceGraph } from '~/types/space'

const space = { id: 'a', name: 'Farm' }
const node = (kind: NodeKind, id: string, change: object = {}) => ({ ...createNode(kind, { x: 0, y: 0 }), id, ...change }) as CanvasNode
const graphOf = (nodes: CanvasNode[]): SpaceGraph => ({
  ...emptyGraph(), nodes, edges: [{ id: 'e', source: 'k', sourceHandle: 'out', target: 'w', targetHandle: 'in' }]
})
const key = node('triggerKey', 'k', { keys: '<F5>' })
const wait = (change: object = {}) => node('wait', 'w', { ms: draft('5'), ...change })

const written = (nodes: CanvasNode[], name = space.name) => scriptOf({ space: { ...space, name }, graph: graphOf(nodes), paths: [] })
function versionOf(nodes: CanvasNode[], name?: string) {
  const { translation } = written(nodes, name)
  return translation && liveScript(translation).version
}
function reasonFor(nodes: CanvasNode[]) {
  const script = written(nodes)
  return script.translation ? undefined : reasonOf(script)
}

const drawn = versionOf([key, wait()])!
const status = (change: Partial<SpaceStatus> = {}): SpaceStatus => ({ id: 'a', version: drawn, state: 'running', error: null, mistakes: 0, ...change })

describe('the version of a script', () => {
  it('stays when only the drawing changes', () => {
    expect(versionOf([key, wait({ position: { x: 500, y: 90 } })])).toBe(drawn)
    expect(versionOf([key, wait(), node('comment', 'c')])).toBe(drawn)
  })
  it('is another one for a changed value, and the same again after undoing it', () => {
    expect(versionOf([key, wait({ ms: draft('6') })])).not.toBe(drawn)
    expect(versionOf([key, wait({ ms: draft('5') })])).toBe(drawn)
  })
  it('can be the name of a folder', () => {
    expect(drawn).toMatch(/^[a-z\d]{1,64}$/)
  })
  it('is only for a script that routd runs', () => {
    const script = written([key, wait()])
    const { code } = liveScript(script.translation!)
    expect(code).toContain('#NoTrayIcon')
    expect(code).toContain('#SingleInstance Off')
    expect(code).toContain('Rout.Start([Space_a], "^!F12", true)')
  })
})

describe('why a space can\'t run', () => {
  it.each([
    [[wait()], 'Add a trigger to start a flow.'],
    [[key, wait({ ms: draft('$gone') })], /gone/],
    [[key, node('killProcess', 'w', { match: { compare: 'equals', text: 'a.exe' } })], 'This can\'t be translated yet.']
  ] as [CanvasNode[], string | RegExp][])('says it in one line', (nodes, reason) => {
    expect(reasonFor(nodes)).toMatch(reason)
  })
})

describe('the banner', () => {
  it('only shows when something is different or wrong', () => {
    expect(bannerOf(undefined, false, drawn)).toBeUndefined()
    expect(bannerOf(status(), false, drawn)).toBeUndefined()
    expect(bannerOf(status({ state: 'starting' }), false, 'other')).toBeUndefined()
    expect(bannerOf(status(), false, 'other')).toEqual({ kind: 'changed' })
    expect(bannerOf(status(), false, undefined)).toEqual({ kind: 'blocked' })
  })
  it('says what went wrong', () => {
    expect(bannerOf(status({ state: 'failed', error: 'Oh no' }), false, 'other')).toEqual({ kind: 'failed', error: 'Oh no' })
    expect(bannerOf(status({ state: 'suspended' }), true, drawn)).toEqual({ kind: 'suspended' })
  })
  it('shows each mistake of a flow until it was seen', () => {
    const broken = status({ error: 'Wait: gone', mistakes: 2 })
    expect(bannerOf(broken, false, drawn, 1)).toEqual({ kind: 'mistake', error: 'Wait: gone', mistakes: 2 })
    expect(bannerOf(broken, false, drawn, 2)).toBeUndefined()
    expect(bannerOf(broken, false, 'other', 1)).toEqual({ kind: 'changed' })
  })
})
