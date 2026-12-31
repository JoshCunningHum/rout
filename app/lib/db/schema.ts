import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { Shot } from '~/lib/picker/geometry'
import type { SpaceGraph } from '~/types/space'

// Key/value app settings.
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull()
})

// Folders and spaces share one order inside their folder. An empty parent means the top level.
// See docs/design/storage.md.
export const folders = sqliteTable('folders', {
  id: text('id').primaryKey(),
  parentId: text('parent_id').references((): AnySQLiteColumn => folders.id),
  name: text('name').notNull(),
  position: integer('position').notNull().default(0)
})

// One canvas, compiled into one script. See docs/design/node-structure.md.
export const spaces = sqliteTable('spaces', {
  id: text('id').primaryKey(),
  folderId: text('folder_id').references(() => folders.id),
  name: text('name').notNull(),
  position: integer('position').notNull().default(0),
  // An enabled space is live, so new ones start off.
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  // Counted on every save, so the list doesn't have to read graphs. Empty until then for older spaces.
  triggerCount: integer('trigger_count'),
  graph: text('graph', { mode: 'json' }).$type<SpaceGraph>().notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull()
})

// What detection nodes were set up on. The pictures are files in the app data folder.
export const screenshots = sqliteTable('screenshots', {
  id: text('id').primaryKey(),
  spaceId: text('space_id').notNull().references(() => spaces.id),
  fileName: text('file_name').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  capturedAt: text('captured_at', { mode: 'json' }).$type<Shot>().notNull(),
  // The name of a screen, or the app of a window.
  source: text('source').notNull()
})
