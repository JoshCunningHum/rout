import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { SpaceGraph } from '~/types/space'

// Key/value app settings.
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull()
})

// One canvas, compiled into one script. See docs/design/node-structure.md.
export const spaces = sqliteTable('spaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  graph: text('graph', { mode: 'json' }).$type<SpaceGraph>().notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull()
})
