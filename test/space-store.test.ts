import { describe, expect, it } from 'vitest'
import { folderPath, libraryTree, searchTree, type LibraryItem } from '~/lib/spaces/library'
import { createLocalStore } from '~/lib/spaces/local-store'
import { createNode } from '~/lib/nodes/registry'
import { emptyGraph } from '~/lib/spaces/store'

function memoryStorage(): Storage {
  const items = new Map<string, string>()
  return {
    get length() { return items.size },
    clear: () => items.clear(),
    getItem: key => items.get(key) ?? null,
    key: index => [...items.keys()][index] ?? null,
    removeItem: key => void items.delete(key),
    setItem: (key, value) => void items.set(key, value)
  }
}

describe('folders', () => {
  it('moves the contents of a deleted folder up one level, in order', async () => {
    const store = createLocalStore(memoryStorage())
    const top = await store.createFolder('Top', null)
    const inner = await store.createFolder('Inner', top.id)
    await store.createSpace('Already there', top.id)
    const space = await store.createSpace('First', inner.id)
    const folder = await store.createFolder('Second', inner.id)

    await store.deleteFolder(inner.id)
    const { folders, spaces } = await store.list()
    expect(folders.map(item => item.id)).toEqual([top.id, folder.id])
    expect(spaces.find(item => item.id === space.id)).toMatchObject({ folderId: top.id, position: 2 })
    expect(folders.find(item => item.id === folder.id)).toMatchObject({ parentId: top.id, position: 3 })
  })

  it('does not move a folder into itself or its subfolders', async () => {
    const store = createLocalStore(memoryStorage())
    const outer = await store.createFolder('Outer', null)
    const inner = await store.createFolder('Inner', outer.id)
    await expect(store.moveFolder(outer.id, inner.id)).rejects.toThrow()
    await expect(store.moveFolder(outer.id, outer.id)).rejects.toThrow()
    await store.moveFolder(inner.id, null)
    expect((await store.list()).folders.find(item => item.id === inner.id)?.parentId).toBeNull()
  })
})

describe('the sidebar tree', () => {
  it('nests folders and keeps the shared order', async () => {
    const store = createLocalStore(memoryStorage())
    await store.createSpace('A', null)
    const folder = await store.createFolder('B', null)
    await store.createSpace('C', null)
    const inner = await store.createFolder('D', folder.id)
    await store.createSpace('E', folder.id)

    const library = await store.list()
    const tree = libraryTree(library)
    expect(tree.map(item => item.name)).toEqual(['A', 'B', 'C'])
    expect(tree[1]!.children!.map(item => item.name)).toEqual(['D', 'E'])
    // An empty folder still opens.
    expect(tree[1]!.children![0]!.children).toEqual([])
    expect(tree[0]!.children).toBeUndefined()
    expect(folderPath(library, inner.id).map(item => item.name)).toEqual(['B', 'D'])
  })
})

describe('searching the sidebar', () => {
  const space = (name: string): LibraryItem => ({ type: 'space', id: name, name, parentId: null })
  const folder = (name: string, children: LibraryItem[]): LibraryItem => ({ type: 'folder', id: name, name, parentId: null, children })
  const items = [folder('Games', [folder('Farm', [space('Water'), space('Harvest')]), space('Chess')]), space('Farm mail')]

  it('keeps the folders around what matches', () => {
    expect(searchTree(items, ' WATER ')).toEqual([folder('Games', [folder('Farm', [space('Water')])])])
  })

  it('keeps everything in a folder that matches', () => {
    expect(searchTree(items, 'farm')).toEqual([
      folder('Games', [folder('Farm', [space('Water'), space('Harvest')])]),
      space('Farm mail')
    ])
  })

  it('finds nothing, or shows everything without a text', () => {
    expect(searchTree(items, 'zzz')).toEqual([])
    expect(searchTree(items, '  ')).toBe(items)
  })
})

describe('graphs', () => {
  it('saves and loads a graph, and forgets it with its space', async () => {
    const store = createLocalStore(memoryStorage())
    const space = await store.createSpace('Test', null)
    expect(await store.loadGraph(space.id)).toEqual(emptyGraph())
    const graph = { ...emptyGraph(), variables: [{ id: 'v', name: 'laps', type: 'number' as const, initial: 0 }] }
    await store.saveGraph(space.id, graph)
    expect(await store.loadGraph(space.id)).toEqual(graph)
    await store.deleteSpace(space.id)
    // A save that was still pending doesn't bring it back.
    await store.saveGraph(space.id, graph)
    await expect(store.loadGraph(space.id)).rejects.toThrow()
  })
})

describe('trigger counts', () => {
  it('follow every save, and are filled in for older spaces', async () => {
    const storage = memoryStorage()
    const store = createLocalStore(storage)
    const space = await store.createSpace('Test', null)
    await store.saveGraph(space.id, { ...emptyGraph(), nodes: [createNode('triggerKey', { x: 0, y: 0 })] })
    expect((await store.list()).spaces[0]!.triggerCount).toBe(1)

    storage.setItem('rout:library', storage.getItem('rout:library')!.replace(/,"triggerCount":1|"triggerCount":1,/, ''))
    expect(storage.getItem('rout:library')).not.toContain('triggerCount')
    expect((await store.list()).spaces[0]!.triggerCount).toBe(1)
  })
})
