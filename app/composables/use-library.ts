import { libraryTree, type Library } from '~/lib/spaces/library'
import type { SpaceOverview } from '~/lib/spaces/overview'
import type { SpaceStore } from '~/lib/spaces/store'

// The folders and spaces, shared by the sidebar and the pages. Changes go to the store first, then the
// list is read again.
export const useLibrary = createSharedComposable(() => {
  const store = useSpaceStore()
  const toast = useToast()
  const library = shallowRef<Library>({ folders: [], spaces: [] })
  const tree = computed(() => libraryTree(library.value))

  async function refresh() {
    library.value = await store.list()
  }

  // Undefined when it failed. The user has been told by then.
  async function change<Result>(run: (store: SpaceStore) => Promise<Result>): Promise<Result | undefined> {
    try {
      const result = await run(store)
      await refresh()
      return result
    } catch (error) {
      toast.add({
        title: 'That didn\'t work',
        description: error instanceof Error ? error.message : String(error),
        color: 'error'
      })
    }
  }

  // The open space was saved. Its other details didn't change, so there is nothing to read again.
  function setOverview(id: string, overview: SpaceOverview) {
    const { folders, spaces } = library.value
    const old = spaces.find(space => space.id === id)
    if (!old || JSON.stringify([old.triggerCount, old.onlyIn]) === JSON.stringify([overview.triggerCount, overview.onlyIn])) return
    library.value = { folders, spaces: spaces.map(space => space.id === id ? { ...space, ...overview } : space) }
  }

  return { library, tree, refresh, change, setOverview }
})
