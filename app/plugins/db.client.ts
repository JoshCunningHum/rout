import { isTauri } from '@tauri-apps/api/core'
import { openDb } from '~/lib/db/client'
import { setDb } from '~/lib/db/instance'
import { migrate } from '~/lib/db/migrate'

// Opens the SQLite database and applies pending migrations before the app renders.
export default defineNuxtPlugin(async () => {
  const ready = useState('db:ready', () => false)
  const error = useState<string | null>('db:error', () => null)

  // The other windows (pages/details.vue and pages/pick.vue) save nothing themselves, so only the main
  // one migrates.
  if (['/details', '/pick'].includes(window.location.pathname)) return

  if (!isTauri()) {
    error.value = 'Not running inside Tauri (start the app with `just up`).'
    return
  }

  try {
    const { sqlite, db } = await openDb()
    await migrate(sqlite)
    setDb(db)
    ready.value = true
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    console.error('Database failed to open:', e)
  }
})
