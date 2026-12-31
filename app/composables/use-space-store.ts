import { db } from '~/lib/db/instance'
import { createLocalStore } from '~/lib/spaces/local-store'
import { createSqliteStore } from '~/lib/spaces/sqlite-store'
import type { SpaceStore } from '~/lib/spaces/store'

// The database in the app, browser storage under `just web`.
export function useSpaceStore(): SpaceStore {
  return useDb().ready.value ? createSqliteStore(db()) : createLocalStore(localStorage)
}
