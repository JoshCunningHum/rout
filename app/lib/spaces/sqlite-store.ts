import { invoke } from '@tauri-apps/api/core'
import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import type { Db } from '~/lib/db/client'
import { folders, mousePaths, screenshots, spaces } from '~/lib/db/schema'
import type { Screenshot } from '~/lib/nodes/detection'
import { screenshotOf } from './file-schema'
import { canMoveFolder, movesOnDelete, nextPosition, type Library } from './library'
import { overviewOf } from './overview'
import { withNewIds } from './space-file'
import { emptyGraph, withoutStrays, type SpaceStore } from './store'

export function createSqliteStore(db: Db): SpaceStore {
  // For spaces saved before there was an overview.
  async function fillInOlder() {
    const older = await db.select({ id: spaces.id, graph: spaces.graph }).from(spaces).where(or(isNull(spaces.triggerCount), isNull(spaces.onlyIn)))
    for (const { id, graph } of older) {
      await db.update(spaces).set(overviewOf(graph)).where(eq(spaces.id, id))
    }
  }

  async function list(): Promise<Library> {
    await fillInOlder()
    const rows = await db.select({
      id: spaces.id,
      folderId: spaces.folderId,
      name: spaces.name,
      position: spaces.position,
      enabled: spaces.enabled,
      triggerCount: spaces.triggerCount,
      onlyIn: spaces.onlyIn,
      createdAt: spaces.createdAt,
      updatedAt: spaces.updatedAt
    }).from(spaces).orderBy(spaces.position)
    return {
      folders: await db.select().from(folders).orderBy(folders.position),
      spaces: rows.map(row => ({ ...row, triggerCount: row.triggerCount ?? 0, onlyIn: row.onlyIn ?? [] }))
    }
  }

  const screenshotRow = (spaceId: string, { id, shot, source }: Screenshot) =>
    ({ id, spaceId, fileName: `${id}.png`, width: shot.width, height: shot.height, capturedAt: shot, source })

  async function deleteScreenshots(ids: string[]) {
    await invoke('delete_screenshots', { ids })
    await db.delete(screenshots).where(inArray(screenshots.id, ids))
  }
  const deletePaths = async (ids: string[]) => void await db.delete(mousePaths).where(inArray(mousePaths.id, ids))

  return {
    list,

    async createFolder(name, parentId) {
      const folder = { id: crypto.randomUUID(), parentId, name, position: nextPosition(await list(), parentId) }
      await db.insert(folders).values(folder)
      return folder
    },
    async renameFolder(id, name) {
      await db.update(folders).set({ name }).where(eq(folders.id, id))
    },
    async moveFolder(id, parentId) {
      const library = await list()
      if (!canMoveFolder(library, id, parentId)) throw new Error('A folder can\'t move into itself')
      await db.update(folders).set({ parentId, position: nextPosition(library, parentId) }).where(eq(folders.id, id))
    },
    // plugin-sql has no transactions across calls. The folder goes last, so stopping partway loses nothing.
    async deleteFolder(id) {
      for (const { type, id: child, parentId, position } of movesOnDelete(await list(), id)) {
        if (type === 'folder') await db.update(folders).set({ parentId, position }).where(eq(folders.id, child))
        else await db.update(spaces).set({ folderId: parentId, position }).where(eq(spaces.id, child))
      }
      await db.delete(folders).where(eq(folders.id, id))
    },

    async createSpace(name, folderId) {
      const now = Date.now()
      const space = {
        id: crypto.randomUUID(),
        folderId,
        name,
        position: nextPosition(await list(), folderId),
        enabled: false,
        ...overviewOf(emptyGraph()),
        createdAt: now,
        updatedAt: now
      }
      await db.insert(spaces).values({ ...space, graph: emptyGraph() })
      return space
    },
    async renameSpace(id, name) {
      await db.update(spaces).set({ name, changed: true, updatedAt: Date.now() }).where(eq(spaces.id, id))
    },
    async moveSpace(id, folderId) {
      const position = nextPosition(await list(), folderId)
      await db.update(spaces).set({ folderId, position }).where(eq(spaces.id, id))
    },
    async setEnabled(id, enabled) {
      await db.update(spaces).set({ enabled }).where(eq(spaces.id, id))
    },
    async deleteSpace(id) {
      const used = await db.select({ id: screenshots.id }).from(screenshots).where(eq(screenshots.spaceId, id))
      await db.delete(screenshots).where(eq(screenshots.spaceId, id))
      await db.delete(mousePaths).where(eq(mousePaths.spaceId, id))
      await db.delete(spaces).where(eq(spaces.id, id))
      await invoke('delete_screenshots', { ids: used.map(({ id }) => id) })
    },

    async loadGraph(id) {
      const [space] = await db.select({ graph: spaces.graph }).from(spaces).where(eq(spaces.id, id))
      if (!space) throw new Error('This space no longer exists')
      return withoutStrays(space.graph)
    },
    async saveGraph(id, graph) {
      await db.update(spaces).set({ graph, changed: true, updatedAt: Date.now(), ...overviewOf(graph) }).where(eq(spaces.id, id))
    },

    async loadScreenshots(spaceId) {
      const rows = await db.select().from(screenshots).where(eq(screenshots.spaceId, spaceId))
      return rows.map(({ id, capturedAt, source }) => ({ id, shot: capturedAt, source }))
    },
    async saveScreenshot(spaceId, screenshot) {
      await db.insert(screenshots).values(screenshotRow(spaceId, screenshot))
    },
    // The files first: a row without a file is deleted the next time, but nothing would find a file without a row.
    deleteScreenshots,

    async loadPaths(spaceId) {
      const rows = await db.select().from(mousePaths).where(eq(mousePaths.spaceId, spaceId))
      return rows.map(({ id, origin, rate, points, place }) => ({ id, origin, rate, points, ...(place && { place }) }))
    },
    // Again after a save that failed halfway is fine.
    async savePaths(spaceId, paths) {
      for (const path of paths) await db.insert(mousePaths).values({ ...path, spaceId }).onConflictDoNothing()
    },
    deletePaths,

    async loadVersions(id) {
      const [space] = await db.select({ name: spaces.name, versions: spaces.versions, changed: spaces.changed, savedAt: spaces.updatedAt })
        .from(spaces).where(eq(spaces.id, id))
      return space
    },
    async markExported(id, versions, savedAt) {
      await db.update(spaces).set({ versions }).where(eq(spaces.id, id))
      await db.update(spaces).set({ changed: false }).where(and(eq(spaces.id, id), eq(spaces.updatedAt, savedAt)))
    },

    // There are no transactions, so the graph comes last. Until then, the space is still the old one.
    async importSpace(file, { id, name, versions, changed }) {
      const { graph, pictures, paths } = withNewIds(file)
      const idsIn = async (table: typeof screenshots | typeof mousePaths) =>
        (await db.select({ id: table.id }).from(table).where(eq(table.spaceId, id))).map(row => row.id)
      const [oldScreenshots, oldPaths] = [await idsIn(screenshots), await idsIn(mousePaths)]
      const [existing] = await db.select({ id: spaces.id }).from(spaces).where(eq(spaces.id, id))
      const now = Date.now()
      const values = { name, versions, changed, graph, ...overviewOf(graph), updatedAt: now }
      if (!existing) {
        await db.insert(spaces).values({
          ...values, id, graph: emptyGraph(), folderId: null, position: nextPosition(await list(), null), enabled: false, createdAt: now
        })
      }
      try {
        for (const picture of pictures) {
          // The row first: a row without a file gets cleaned up, but nothing would find a file without a row.
          await db.insert(screenshots).values(screenshotRow(id, screenshotOf(picture)))
          await invoke('add_screenshot', { id: picture.id, png: picture.png, size: [picture.width, picture.height] })
        }
        for (const path of paths) await db.insert(mousePaths).values({ ...path, spaceId: id })
        await db.update(spaces).set(values).where(eq(spaces.id, id))
      } catch (error) {
        await deleteScreenshots(pictures.map(({ id }) => id)).catch(console.error)
        await deletePaths(paths.map(({ id }) => id))
        if (!existing) await db.delete(spaces).where(eq(spaces.id, id))
        throw error
      }
      // The import worked by now. What stays behind is deleted when the space closes.
      try {
        if (oldScreenshots.length) await deleteScreenshots(oldScreenshots)
        if (oldPaths.length) await deletePaths(oldPaths)
      } catch (error) {
        console.error('What the space used before the import was not deleted:', error)
      }
    }
  }
}
