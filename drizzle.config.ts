import { defineConfig } from 'drizzle-kit'

// Only used to write SQL migrations into drizzle/ (`just db-generate <name>`).
// They are applied when the app starts, by app/lib/db/migrate.ts, not by drizzle-kit.
export default defineConfig({
  dialect: 'sqlite',
  schema: './app/lib/db/schema.ts',
  out: './drizzle'
})
