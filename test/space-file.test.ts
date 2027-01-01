import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb } from '~/lib/db/client'
import { migrate } from '~/lib/db/migrate'
import { mousePaths, screenshots, spaces } from '~/lib/db/schema'
import { createNode, NODES } from '~/lib/nodes/registry'
import { draft } from '~/lib/nodes/values'
import { compareVersions, freeSpaceName, readFile, risksOf, toFile, withNewIds, type SpaceToExport } from '~/lib/spaces/space-file'
import { createSqliteStore } from '~/lib/spaces/sqlite-store'
import { emptyGraph } from '~/lib/spaces/store'
import type { CanvasNode, NodeKind, NodeOf, SpaceGraph } from '~/types/space'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@tauri-apps/plugin-sql', () => ({
  default: {
    async load() {
      const database = new DatabaseSync(':memory:')
      return {
        execute: async (sql: string, values: SQLInputValue[] = []) => void database.prepare(sql).run(...values),
        select: async (sql: string, values: SQLInputValue[] = []) => database.prepare(sql).all(...values)
      }
    }
  }
}))

const [A, B, C, D] = ['a', 'b', 'c', 'd'].map(digit => `${digit.repeat(8)}-0000-4000-8000-000000000000`) as [string, string, string, string]
const PNG = 'aGk='

const node = (kind: NodeKind, id: string, change: object = {}) => ({ ...createNode(kind, { x: 0, y: 0 }), id, ...change }) as CanvasNode
const graphOf = (nodes: CanvasNode[], rest: Partial<SpaceGraph> = {}): SpaceGraph => ({ ...emptyGraph(), nodes, ...rest })

const SHOT = { name: 'main', left: 100, top: 50, width: 800, height: 600, windows: [{ left: 0, top: 0, width: 5, height: 5 }] }
const target = { left: 10, top: 20, right: 40, bottom: 60 }

function spaceOf(change: Partial<SpaceToExport> = {}): SpaceToExport {
  return {
    id: A,
    name: 'Farm',
    versions: [B],
    graph: graphOf([
      node('detectImage', 'find', { images: [{ id: 'found', screenshotId: 'shot', target, tolerance: draft('10') }] }),
      node('detectText', 'read', { screenshotId: 'shot', target }),
      node('moveMouse', 'move', { motion: 'path', pathId: 'path' })
    ]),
    screenshots: [{ id: 'shot', shot: SHOT, source: 'main' }],
    paths: [
      { id: 'path', origin: { kind: 'window' }, rate: 500, points: '1,2,-3,4' },
      { id: 'unused', origin: { kind: 'window' }, rate: 500, points: '1,2' }
    ],
    ...change
  }
}
const fileOf = (change?: Partial<SpaceToExport>) => toFile(spaceOf(change), async () => PNG)
const again = (file: unknown) => readFile(JSON.stringify(file))

describe('writing a file', () => {
  it('only has the parts of screenshots that are used, once', async () => {
    const cut = vi.fn(async () => PNG)
    const { pictures, space } = await toFile(spaceOf(), cut)
    expect(cut.mock.calls).toEqual([['shot', target]])
    expect(pictures).toEqual([{ id: 'picture-1', png: PNG, source: 'main', name: 'main', left: 110, top: 70, width: 30, height: 40 }])
    expect(space.graph.nodes[0]).toMatchObject({ images: [{ screenshotId: 'picture-1', target: { left: 0, top: 0, right: 30, bottom: 40 } }] })
  })

  it('leaves out screenshots without a part, and unused paths', async () => {
    const { pictures, space, paths } = await fileOf({ graph: graphOf([node('detectText', 'read', { screenshotId: 'shot' })]) })
    expect(pictures).toEqual([])
    expect(space.graph.nodes[0]).not.toHaveProperty('screenshotId')
    expect(paths).toEqual([])
  })
})

describe('a trigger on the screen', () => {
  it('has the pictures of its images and of its position', async () => {
    const trigger = node('triggerScreen', 'look', { images: [{ id: 'found', screenshotId: 'shot', target, tolerance: draft('10') }], at: draft('[1, 2]'), pictures: { at: 'shot' } })
    const file = again(await fileOf({ graph: graphOf([trigger], { overrides: { capture: { image: 'duplication' } } }) }))
    expect(file.pictures).toHaveLength(2)
    const { graph, pictures } = withNewIds(file)
    expect(graph.overrides).toEqual({ capture: { image: 'duplication' } })
    const ids = pictures.map(({ id }) => id)
    const { images, pictures: places } = graph.nodes[0] as NodeOf<'triggerScreen'>
    expect(ids).toEqual(expect.arrayContaining([images[0]!.screenshotId, places!.at]))
    expect(images[0]!.screenshotId).not.toBe(places!.at)
  })
})

describe('the log', () => {
  it('is left out when importing', async () => {
    const file = await fileOf()
    expect(again({ ...file, log: { lines: [{ number: 1 }], pictures: {} } })).toEqual(again(file))
  })

  it('stays turned off in the file', async () => {
    const file = await fileOf({ graph: graphOf([], { overrides: { leaveOutLog: true, clearLog: true, overlay: 'topLeft' } }) })
    expect(again(file).space.graph.overrides).toEqual({ leaveOutLog: true, clearLog: true, overlay: 'topLeft' })
  })
})

describe('pictures of positions', () => {
  const at = draft('[1, 2]')
  const whole = { left: 0, top: 0, right: 800, bottom: 600 }
  const nodes = [
    node('click', 'one', { at, pictures: { at: 'shot' } }),
    node('drag', 'two', { from: at, to: at, pictures: { from: 'shot', to: 'gone' } }),
    node('click', 'empty', { pictures: { at: 'shot' } })
  ]

  it('are whole and there once, and only for fields that have a position', async () => {
    const cut = vi.fn(async () => PNG)
    const { pictures, space } = await toFile(spaceOf({ graph: graphOf(nodes) }), cut)
    expect(cut.mock.calls).toEqual([['shot', whole]])
    expect(pictures).toMatchObject([{ id: 'picture-1', width: 800, height: 600 }])
    expect(space.graph.nodes.map(node => 'pictures' in node ? node.pictures : undefined)).toEqual([{ at: 'picture-1' }, { from: 'picture-1' }, undefined])
  })

  it('get new ids', async () => {
    const { graph, pictures } = withNewIds(again(await fileOf({ graph: graphOf(nodes) })))
    expect(pictures[0]!.id).not.toBe('picture-1')
    expect(graph.nodes[0]).toMatchObject({ pictures: { at: pictures[0]!.id } })
    expect(graph.nodes[1]).toMatchObject({ pictures: { from: pictures[0]!.id } })
  })
})

describe('reading a file', () => {
  it('gives back every kind of node', async () => {
    const kinds = Object.keys(NODES) as NodeKind[]
    const { space } = await fileOf({
      graph: graphOf(kinds.map(kind => node(kind, kind, { label: 'Name' })), {
        variables: [
          { id: 'v', name: 'items', type: 'list', initial: [1, 'two', [true]] },
          { id: 'w', name: 'stats', type: 'dictionary', values: ['number'], initial: { kind: 'draft', text: '\'hp\': 50\n\'oops' } }
        ],
        edges: [{ id: 'e', source: 'wait', sourceHandle: 'out', target: 'click', targetHandle: 'in', stacked: true }],
        onlyIn: [{ exe: { compare: 'equals', text: 'game.exe', matchCase: false } }],
        overrides: { clickRegion: draft('[0, 0, 1, 1]') }
      })
    })
    expect(again(await fileOf({ graph: space.graph })).space.graph).toEqual(space.graph)
  })

  it('is the same after writing and reading', async () => {
    const file = await fileOf()
    expect(again(file)).toEqual(file)
  })

  it('leaves out what it doesn\'t know', async () => {
    const file = await fileOf()
    expect(again({ ...file, extra: 1, space: { ...file.space, enabled: true } })).toEqual(file)
  })

  it('leaves out wires and boxes that aren\'t there', async () => {
    const { space } = await fileOf({
      graph: graphOf([
        node('wait', 'a', { parentId: 'gone' }), node('wait', 'b', { parentId: 'a' }),
        node('group', 'g', { parentId: 'h' }), node('group', 'h', { parentId: 'g' })
      ], { edges: [{ id: 'e', source: 'a', sourceHandle: 'out', target: 'gone', targetHandle: 'in' }] })
    })
    const { graph } = again(await fileOf({ graph: space.graph })).space
    expect(graph.edges).toEqual([])
    expect(graph.nodes.filter(node => 'parentId' in node)).toEqual([])
  })

  it.each<[string, (file: Awaited<ReturnType<typeof fileOf>>) => unknown, RegExp]>([
    ['something else', () => ({ hello: 1 }), /isn't a rout space/],
    ['a newer format', file => ({ ...file, formatVersion: 2 }), /newer version of rout/],
    ['a newer graph', file => ({ ...file, space: { ...file.space, graph: { ...file.space.graph, version: 99 } } }), /newer version of rout/],
    ['an id that is a path', file => ({ ...file, space: { ...file.space, id: '../../x' } }), /damaged. space.id/],
    ['no versions', file => ({ ...file, space: { ...file.space, versions: [] } }), /damaged. space.versions/],
    ['an unknown node', file => ({ ...file, space: { ...file.space, graph: graphOf([{ ...node('wait', 'a'), kind: 'magic' } as never]) } }), /no node magic/],
    ['a wrong field', file => ({ ...file, space: { ...file.space, graph: graphOf([node('triggerKey', 'a', { keys: 5 })]) } }), /keys/],
    ['the same node twice', file => ({ ...file, space: { ...file.space, graph: graphOf([node('wait', 'a'), node('wait', 'a')]) } }), /same id/],
    ['a variable of another type', file => ({
      ...file, space: { ...file.space, graph: graphOf([], { variables: [{ id: 'v', name: 'n', type: 'number', initial: 'x' }] }) }
    }), /another type/]
  ])('refuses %s', async (_, change, message) => {
    const file = await fileOf()
    expect(() => again(change(file))).toThrow(message)
  })

  it('reads a file with settings between its wires, from version 0.0.1', async () => {
    const wire = { id: 'w', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' }
    const strays = [[{ exe: { compare: 'equals', text: '', matchCase: false } }], { clickRegion: draft('[0, 0, 5, 5]') }]
    const data = JSON.parse(JSON.stringify(await toFile(spaceOf({ graph: graphOf([node('wait', 'a'), node('wait', 'b')]) }), async () => PNG)))
    data.space.graph.edges = [strays[0], wire, strays[1]]
    expect(readFile(JSON.stringify(data)).space.graph.edges).toEqual([wire])
  })

  it('refuses half a file', async () => {
    expect(() => readFile(JSON.stringify({ format: 'rout/space' }).slice(0, -4))).toThrow('isn\'t a rout space')
  })
})

describe('versions', () => {
  it.each([
    ['a space that isn\'t here', [A], undefined, { result: 'new' }],
    ['the same version', [A, B], { versions: [A, B], changed: false }, { result: 'same' }],
    ['the same version, with changes here', [A, B], { versions: [A, B], changed: true }, { result: 'ask', reason: 'changed' }],
    ['a newer one', [A, B, C], { versions: [A], changed: false }, { result: 'newer' }],
    ['a newer one, with changes here', [A, B], { versions: [A], changed: true }, { result: 'ask', reason: 'changed' }],
    ['an older one', [A], { versions: [A, B], changed: false }, { result: 'ask', reason: 'older' }],
    ['two that were made from the same one', [A, B], { versions: [A, C], changed: false }, { result: 'ask', reason: 'apart' }],
    ['a longer one that went another way', [A, B, D], { versions: [A, C], changed: false }, { result: 'ask', reason: 'apart' }],
    ['a space that was never exported', [A], { versions: [], changed: true }, { result: 'ask', reason: 'changed' }]
  ])('compares %s', (_, file, mine, result) => expect(compareVersions(file, mine)).toEqual(result))

  it('names a second one', () => {
    expect(freeSpaceName('Farm', new Set(['Farm']))).toBe('Farm 2')
    expect(freeSpaceName('Farm 2', new Set(['Farm 2', 'Farm 3']))).toBe('Farm 4')
  })

  it('says what to look at', () => {
    expect(risksOf(graphOf([node('runCommand', 'a'), node('deletePath', 'b'), node('wait', 'c')]))).toEqual(['run commands', 'delete files'])
  })
})

describe('the database', () => {
  beforeEach(() => void invoke.mockReset())

  async function open() {
    const { sqlite, db } = await openDb()
    await migrate(sqlite)
    const store = createSqliteStore(db)
    const rows = async () => ({
      pictures: (await db.select().from(screenshots)).map(({ id, spaceId }) => [spaceId, id]),
      paths: (await db.select().from(mousePaths)).map(({ id, spaceId }) => [spaceId, id])
    })
    return { db, store, rows }
  }
  const into = { id: A, name: 'Farm', versions: [B], changed: false }

  it('follows changes since the last export', async () => {
    const { store } = await open()
    const { id } = await store.createSpace('Farm', null)
    const versions = async () => (await store.loadVersions(id))!
    expect(await versions()).toMatchObject({ versions: [], changed: true })
    await store.markExported(id, [B], (await versions()).savedAt)
    expect(await versions()).toMatchObject({ versions: [B], changed: false })
    await store.moveSpace(id, null)
    expect(await versions()).toMatchObject({ changed: false })
    await store.renameSpace(id, 'Mine')
    expect(await versions()).toMatchObject({ versions: [B], changed: true })
    // Saved while the dialog was open.
    await store.markExported(id, [B, C], 1)
    expect(await versions()).toMatchObject({ versions: [B, C], changed: true })
  })

  it('adds a space with its pictures and paths, turned off', async () => {
    const { store, rows } = await open()
    await store.importSpace(again(await fileOf()), into)
    expect((await store.list()).spaces).toMatchObject([{ id: A, name: 'Farm', enabled: false, folderId: null }])
    const [shot] = await store.loadScreenshots(A)
    const [path] = await store.loadPaths(A)
    expect(shot!.shot).toEqual({ name: 'main', left: 110, top: 70, width: 30, height: 40, windows: [] })
    expect((await store.loadGraph(A)).nodes).toMatchObject([{ images: [{ screenshotId: shot!.id }] }, { screenshotId: shot!.id }, { pathId: path!.id }])
    expect(invoke.mock.calls).toEqual([['add_screenshot', { id: shot!.id, png: PNG, size: [30, 40] }]])
    expect(await rows()).toMatchObject({ pictures: { length: 1 }, paths: { length: 1 } })
  })

  it('updates the same space, and keeps where it is', async () => {
    const { db, store, rows } = await open()
    const file = again(await fileOf())
    await store.importSpace(file, into)
    const folder = await store.createFolder('Games', null)
    await store.moveSpace(A, folder.id)
    await db.update(spaces).set({ enabled: true }).where(eq(spaces.id, A))
    const before = await rows()
    await store.importSpace(file, { ...into, name: 'New name', versions: [B, C] })
    expect((await store.list()).spaces).toMatchObject([{ id: A, name: 'New name', folderId: folder.id, enabled: true }])
    expect(await store.loadVersions(A)).toMatchObject({ versions: [B, C], changed: false })
    const after = await rows()
    expect(after).toMatchObject({ pictures: { length: 1 }, paths: { length: 1 } })
    expect(after.pictures).not.toEqual(before.pictures)
    expect(invoke).toHaveBeenLastCalledWith('delete_screenshots', { ids: [before.pictures[0]![1]] })
  })

  it('never touches another space, whatever ids a file has', async () => {
    const { store, rows } = await open()
    const file = again(await fileOf())
    await store.importSpace(file, into)
    const before = await rows()
    await store.importSpace(file, { id: D, name: 'Farm 2', versions: [], changed: true })
    const after = await rows()
    expect(after.pictures).toEqual(expect.arrayContaining(before.pictures))
    expect(after.pictures).toHaveLength(2)
    expect(new Set(after.pictures.map(([, id]) => id)).size).toBe(2)
  })

  it('stays as it was when a picture is broken', async () => {
    const { store, rows } = await open()
    const file = again(await fileOf())
    const fail = async (command: string) => {
      if (command === 'add_screenshot') throw new Error('broken')
    }
    invoke.mockImplementation(fail)
    await expect(store.importSpace(file, into)).rejects.toThrow('broken')
    expect((await store.list()).spaces).toEqual([])
    expect(await rows()).toEqual({ pictures: [], paths: [] })

    invoke.mockReset()
    await store.importSpace(file, into)
    const [before, graph] = [await rows(), await store.loadGraph(A)]
    invoke.mockImplementation(fail)
    await expect(store.importSpace(file, { ...into, versions: [B, C] })).rejects.toThrow('broken')
    expect(await rows()).toEqual(before)
    expect(await store.loadGraph(A)).toEqual(graph)
    expect(await store.loadVersions(A)).toMatchObject({ versions: [B] })
  })
})
