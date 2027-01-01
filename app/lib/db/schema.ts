import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { Shot } from '~/lib/picker/geometry'
import type { MousePath } from '~/lib/recording/paths'
import type { Origin, SpaceGraph, WindowMatch } from '~/types/space'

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
  // The apps it only works in, kept in the same way.
  onlyIn: text('only_in', { mode: 'json' }).$type<WindowMatch[]>(),
  graph: text('graph', { mode: 'json' }).$type<SpaceGraph>().notNull(),
  // An id for every version that was exported, oldest first, also the ones from before an import.
  versions: text('versions', { mode: 'json' }).$type<string[]>().notNull().default([]),
  // Whether it's different from the last of them.
  changed: integer('changed', { mode: 'boolean' }).notNull().default(true),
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

// How the mouse moved in recordings. Outside the graph, since one can have thousands of points.
export const mousePaths = sqliteTable('mouse_paths', {
  id: text('id').primaryKey(),
  spaceId: text('space_id').notNull().references(() => spaces.id),
  origin: text('origin', { mode: 'json' }).$type<Origin>().notNull(),
  // Points per second.
  rate: integer('rate').notNull(),
  points: text('points').notNull(),
  // Where it was recorded, to show it.
  place: text('place', { mode: 'json' }).$type<NonNullable<MousePath['place']>>()
})
