import { invoke, isTauri } from '@tauri-apps/api/core'
import type { Picked, PickGoal } from '~/lib/picker/messages'

export interface OpenWindow {
  id: number
  app: string
  title: string
}

export type PickSource = { source: 'screens' | 'key' } | { source: 'window', windowId: number }

// Picks something on a frozen picture of the screens. See src-tauri/src/capture.rs.
export function useScreenPicker() {
  const toast = useToast()
  const windows = shallowRef<OpenWindow[]>([])
  // Why the list is empty.
  const problem = ref('')

  async function refreshWindows() {
    if (!isTauri()) {
      problem.value = 'Only in the app, not in a browser'
      return
    }
    try {
      windows.value = await invoke<OpenWindow[]>('list_windows')
      problem.value = windows.value.length ? '' : 'No open windows found'
    } catch (error) {
      windows.value = []
      problem.value = String(error)
    }
  }

  // Null when it was canceled or didn't work.
  async function pick(goal: PickGoal, source: PickSource = { source: 'screens' }): Promise<Picked | null> {
    if (!isTauri()) {
      toast.add({ id: 'pick', title: 'Picking only works in the app', description: 'You can type it here.' })
      return null
    }
    try {
      return await invoke<Picked | null>('pick', { request: { goal, ...source } })
    } catch (error) {
      toast.add({ id: 'pick', title: 'Picking didn\'t work', description: String(error), color: 'error' })
      return null
    }
  }

  return { windows, problem, refreshWindows, pick }
}
