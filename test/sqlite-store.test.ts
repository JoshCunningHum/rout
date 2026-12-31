import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { openDb } from '~/lib/db/client'
import { loadMigrations, migrate } from '~/lib/db/migrate'
import { spaces } from '~/lib/db/schema'
import { createNode } from '~/lib/nodes/registry'
import { emptyGraph } from '~/lib/spaces/store'
import { createSqliteStore } from '~/lib/spaces/sqlite-store'

// The app's own queries and migrations, on a real database in memory.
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

const withTriggers = (count: number) => ({
  ...emptyGraph(),
  nodes: Array.from({ length: count }, () => createNode('triggerKey', { x: 0, y: 0 }))
})

describe('trigger counts', () => {
  it('follow every save', async () => {
    const { sqlite, db } = await openDb()
    await migrate(sqlite)
    const store = createSqliteStore(db)
    const { id } = await store.createSpace('Test', null)
    expect((await store.list()).spaces[0]!.triggerCount).toBe(0)
    await store.saveGraph(id, withTriggers(2))
    expect((await store.list()).spaces[0]!.triggerCount).toBe(2)
  })

  it('are filled in for a space from before there were any', async () => {
    const { sqlite, db } = await openDb()
    const migrations = loadMigrations()
    const added = migrations.findIndex(({ name }) => name.endsWith('add_trigger_count'))
    await migrate(sqlite, migrations.slice(0, added))
    await sqlite.execute(
      'INSERT INTO spaces (id, name, graph, created_at, updated_at) VALUES (?, ?, ?, 1, 1)',
      ['old', 'Old', JSON.stringify(withTriggers(3))]
    )
    await migrate(sqlite, migrations)

    expect((await createSqliteStore(db).list()).spaces).toMatchObject([{ id: 'old', triggerCount: 3, updatedAt: 1 }])
    expect(await db.select({ count: spaces.triggerCount }).from(spaces).where(eq(spaces.id, 'old'))).toEqual([{ count: 3 }])
  })
})

describe('mouse paths', () => {
  it('belong to their space', async () => {
    const { sqlite, db } = await openDb()
    await migrate(sqlite)
    const store = createSqliteStore(db)
    const [one, other] = [await store.createSpace('One', null), await store.createSpace('Other', null)]
    const path = (id: string) => ({ id, origin: { kind: 'window' } as const, rate: 500, points: '1,2,3,4' })
    const placed = { ...path('d'), place: { corner: { x: 1, y: 2 }, screens: [{ name: 'main', left: 0, top: 0, width: 9, height: 9 }] } }
    await store.savePaths(other.id, [placed])
    expect(await store.loadPaths(other.id)).toEqual([placed])
    await store.savePaths(one.id, [path('a'), path('b')])
    // Again, after a save that failed halfway.
    await store.savePaths(one.id, [path('a')])
    await store.savePaths(other.id, [path('c')])
    expect(await store.loadPaths(one.id)).toEqual([path('a'), path('b')])
    await store.deletePaths(['a'])
    expect(await store.loadPaths(one.id)).toEqual([path('b')])
  })
})
