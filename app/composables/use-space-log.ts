import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { readDetails, type LogDetails } from '~/lib/log-details'
import { addBatch, type LogBatch, type LogLine } from '~/lib/run-log'

// The log of one space, which routd keeps. Only listens while `isOpen`.
export function useSpaceLog(id: string, isOpen: Ref<boolean>) {
  const { isAvailable, byId } = useRunning()
  const toast = useToast()

  // Only the list as a whole is tracked, since it can have 50 000 lines.
  const lines = shallowRef<LogLine[]>([])
  // Of the call that is listened to. Batches of an older one can still come in.
  let run = ''

  const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

  async function open() {
    const current = run = crypto.randomUUID()
    try {
      await invoke('watch_log', { id, run })
      // Closed again in the meantime.
      if (run !== current) await invoke('unwatch_log', { run: current })
    } catch (error) {
      if (run === current) run = ''
      toast.add({ title: 'The log didn\'t open', description: messageOf(error), color: 'error' })
    }
  }

  function close() {
    if (!run) return
    void invoke('unwatch_log', { run })
    run = ''
    lines.value = []
  }

  async function clear() {
    try {
      await invoke('clear_log', { id })
    } catch (error) {
      toast.add({ title: 'The log wasn\'t cleared', description: messageOf(error), color: 'error' })
    }
  }

  // Everything about one line. Nothing when it's gone, or when routd was closed.
  async function detailsOf(line: number): Promise<LogDetails | null> {
    try {
      return readDetails(await invoke<Record<string, string>>('log_details', { id, line }))
    } catch {
      return null
    }
  }

  if (isAvailable) {
    const listening = listen<{ run: string, batch: LogBatch | null }>('space-log', ({ payload }) => {
      if (payload.run !== run) return
      // routd was closed. What it said stays until it's back.
      if (!payload.batch) {
        run = ''
        return
      }
      lines.value = addBatch(lines.value, payload.batch)
    })
    watch(isOpen, async (isOpen) => {
      await listening
      if (isOpen) await open()
      else close()
    }, { immediate: true })
    watch(() => byId.value.has(id), (isThere) => {
      if (isThere && isOpen.value && !run) void open()
    })
    onScopeDispose(() => {
      close()
      void listening.then(stop => stop())
    })
  }

  // An error since the log was last open.
  const hasNews = ref(false)
  const status = computed(() => byId.value.get(id))
  watch(() => [status.value?.mistakes ?? 0, status.value?.state === 'failed'] as const, ([mistakes, failed], before) => {
    if (!isOpen.value && (mistakes > (before?.[0] ?? 0) || (failed && !before?.[1]))) hasNews.value = true
  }, { immediate: true })
  watch(isOpen, (isOpen) => {
    if (isOpen) hasNews.value = false
  })

  return { isAvailable, lines, hasNews, clear, detailsOf }
}
