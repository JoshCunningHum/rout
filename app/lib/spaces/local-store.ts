import type { SpaceGraph } from '~/types/space'
import { canMoveFolder, movesOnDelete, nextPosition, type Library } from './library'
import { overviewOf } from './overview'
import { emptyGraph, withoutStrays, type SpaceStore } from './store'

const LIBRARY_KEY = 'rout:library'
const graphKey = (id: string) => `rout:graph:${id}`

// Used by `just web`, where there is no database.
export function createLocalStore(storage: Storage): SpaceStore {
  function read(): Library {
    const saved = storage.getItem(LIBRARY_KEY)
    return saved ? JSON.parse(saved) : { folders: [], spaces: [] }
  }

  function change(update: (library: Library) => void) {
    const library = read()
    update(library)
    storage.setItem(LIBRARY_KEY, JSON.stringify(library))
  }

  function patch<Item extends { id: string }>(items: Item[], id: string, values: Partial<Item>) {
    const item = items.find(item => item.id === id)
    if (item) Object.assign(item, values)
  }

  return {
    async list() {
      const library = read()
      // Saved before there was an overview.
      for (const space of library.spaces) {
        if (space.triggerCount !== undefined && space.onlyIn) continue
        const graph = storage.getItem(graphKey(space.id))
        Object.assign(space, overviewOf(graph ? JSON.parse(graph) : emptyGraph()))
      }
      return library
    },

    async createFolder(name, parentId) {
      const folder = { id: crypto.randomUUID(), parentId, name, position: nextPosition(read(), parentId) }
      change(library => library.folders.push(folder))
      return folder
    },
    async renameFolder(id, name) {
      change(library => patch(library.folders, id, { name }))
    },
    async moveFolder(id, parentId) {
      change((library) => {
        if (!canMoveFolder(library, id, parentId)) throw new Error('A folder can\'t move into itself')
        patch(library.folders, id, { parentId, position: nextPosition(library, parentId) })
      })
    },
    async deleteFolder(id) {
      change((library) => {
        for (const move of movesOnDelete(library, id)) {
          if (move.type === 'folder') patch(library.folders, move.id, { parentId: move.parentId, position: move.position })
          else patch(library.spaces, move.id, { folderId: move.parentId, position: move.position })
        }
        library.folders = library.folders.filter(folder => folder.id !== id)
      })
    },

    async createSpace(name, folderId) {
      const now = Date.now()
      const space = {
        id: crypto.randomUUID(),
        folderId,
        name,
        position: nextPosition(read(), folderId),
        enabled: false,
        ...overviewOf(emptyGraph()),
        createdAt: now,
        updatedAt: now
      }
      storage.setItem(graphKey(space.id), JSON.stringify(emptyGraph()))
      change(library => library.spaces.push(space))
      return space
    },
    async renameSpace(id, name) {
      change(library => patch(library.spaces, id, { name }))
    },
    async moveSpace(id, folderId) {
      change(library => patch(library.spaces, id, { folderId, position: nextPosition(library, folderId) }))
    },
    async setEnabled(id, enabled) {
      change(library => patch(library.spaces, id, { enabled }))
    },
    async deleteSpace(id) {
      change((library) => {
        library.spaces = library.spaces.filter(space => space.id !== id)
      })
      storage.removeItem(graphKey(id))
    },

    async loadGraph(id) {
      const saved = storage.getItem(graphKey(id))
      if (!saved) throw new Error('This space no longer exists')
      return withoutStrays(JSON.parse(saved) as SpaceGraph)
    },
    async saveGraph(id, graph) {
      // A last save can arrive after the space was deleted.
      if (!read().spaces.some(space => space.id === id)) return
      storage.setItem(graphKey(id), JSON.stringify(graph))
      change(library => patch(library.spaces, id, { updatedAt: Date.now(), ...overviewOf(graph) }))
    },

    // A browser can't take them.
    loadScreenshots: async () => [],
    async saveScreenshot() {
      throw new Error('Screenshots only work in the app')
    },
    async deleteScreenshots() {},

    // Recording only works in the app too.
    loadPaths: async () => [],
    async savePaths() {},
    async deletePaths() {},

    // And so do files.
    loadVersions: async () => undefined,
    async markExported() {},
    async importSpace() {
      throw new Error('Importing only works in the app')
    }
  }
}
