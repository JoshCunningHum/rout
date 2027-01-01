import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { NOTHING_RUNS, reasonOf, type RunningStatus } from '~/lib/running'
import { DEFAULT_SLOW_MODE, type SlowMode } from '~/lib/slow-mode'
import { liveScript, scriptOf } from '~/lib/translators/space-script'

// Turning spaces on and off. routd runs them, and says how they are doing. See docs/design/running.md.
export const useRunning = createSharedComposable(() => {
  const store = useSpaceStore()
  const { library, change, refresh } = useLibrary()
  const { openSpace } = useSpaceFiles()
  const toast = useToast()

  const isAvailable = isTauri() && useDb().ready.value && navigator.userAgent.includes('Windows')
  const status = shallowRef<RunningStatus>(NOTHING_RUNS)
  const byId = computed(() => new Map(status.value.spaces.map(space => [space.id, space])))
  // Being started or stopped by this window.
  const busy = ref(new Set<string>())

  const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

  async function doing(id: string, title: string, run: () => Promise<void>) {
    if (busy.value.has(id)) return
    busy.value.add(id)
    try {
      await run()
    } catch (error) {
      toast.add({ title, description: messageOf(error), color: 'error' })
    } finally {
      busy.value.delete(id)
    }
  }

  // What is saved, as a script. Without one, it says why.
  async function load(id: string) {
    const space = library.value.spaces.find(space => space.id === id)
    if (!space) throw new Error('This space no longer exists')
    const [graph, paths] = await Promise.all([store.loadGraph(id), store.loadPaths(id)])
    const script = scriptOf({ space: { id, name: space.name }, graph, paths })
    if (!script.translation) throw new Error(reasonOf(script))
    return liveScript(script.translation)
  }

  // By space. The script reads it from a file, so a change counts right away.
  const slowModes = useLocalStorage<Record<string, SlowMode>>('rout:slow-modes', {})
  const slowModeOf = (id: string) => slowModes.value[id] ?? DEFAULT_SLOW_MODE

  function applySlowMode(id: string) {
    const { isOn, delay } = slowModeOf(id)
    return invoke('set_slow', { id, delay: isOn ? delay : null })
  }
  // Dragging the slider gives many values.
  const applySoon = useDebounceFn(async (id: string) => {
    try {
      await applySlowMode(id)
    } catch (error) {
      toast.add({ title: 'Slow mode didn\'t change', description: messageOf(error), color: 'error' })
    }
  }, 150)
  function setSlowMode(id: string, mode: SlowMode) {
    slowModes.value = { ...slowModes.value, [id]: mode }
    if (isAvailable) void applySoon(id)
  }

  // Also puts a changed script in the place of the one that runs.
  const start = (id: string) => doing(id, 'The space didn\'t start', async () => {
    const page = openSpace.value
    if (page?.id === id && !await page.save()) throw new Error('Its last changes couldn\'t be saved')
    const script = await load(id)
    if (!library.value.spaces.find(space => space.id === id)?.enabled) await change(store => store.setEnabled(id, true))
    await invoke('watch_spaces')
    await applySlowMode(id)
    await invoke('start_space', { id, ...script })
  })

  const stop = (id: string) => doing(id, 'The space didn\'t stop', async () => {
    await change(store => store.setEnabled(id, false))
    await invoke('stop_space', { id })
  })

  async function resume() {
    try {
      await invoke('resume_spaces')
    } catch (error) {
      toast.add({ title: 'Not everything started again', description: messageOf(error), color: 'error' })
    }
  }

  // Before a space is deleted.
  async function forget(id: string) {
    if (isAvailable) await invoke('forget_space', { id })
    slowModes.value = Object.fromEntries(Object.entries(slowModes.value).filter(([other]) => other !== id))
  }

  // The spaces that were on when rout or routd was closed. One that runs already is left alone.
  async function startEnabled() {
    await refresh()
    for (const { id, enabled } of library.value.spaces) {
      if (enabled && !byId.value.has(id)) await start(id)
    }
  }

  async function begin() {
    let isFirst = true
    // Nothing at all means that routd was closed.
    await listen<RunningStatus | null>('spaces-status', ({ payload }) => {
      status.value = payload ?? NOTHING_RUNS
      if (!payload || !isFirst) return
      isFirst = false
      void startEnabled()
    })
    await invoke('watch_spaces')
  }
  if (isAvailable) {
    begin().catch(error => toast.add({ title: 'Spaces can\'t run', description: messageOf(error), color: 'error', duration: 0 }))
  }

  return { isAvailable, status, byId, busy, start, stop, resume, forget, slowModeOf, setSlowMode }
})
