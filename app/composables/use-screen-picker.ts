import { invoke, isTauri } from '@tauri-apps/api/core'
import type { Screenshot } from '~/lib/nodes/detection'
import type { PickAnswer, Picked, PickGoal } from '~/lib/picker/messages'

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

  // Null when it was canceled or didn't work. With `keeps`, the picture of the window it was picked on is saved as a
  // screenshot.
  async function pick(goal: PickGoal, source: PickSource = { source: 'screens' }, keeps = false): Promise<Picked & { screenshot?: Screenshot } | null> {
    if (!isTauri()) {
      toast.add({ id: 'pick', title: 'Picking only works in the app', description: 'You can type it here.' })
      return null
    }
    try {
      const app = source.source === 'window' ? windows.value.find(({ id }) => id === source.windowId)?.app : undefined
      const keep = keeps ? crypto.randomUUID() : undefined
      const { picked, shot, problem } = await invoke<PickAnswer>('pick', { request: { goal, keep, ...source } })
      if (problem) toast.add({ id: 'pick', title: 'The picture of the app wasn\'t saved', description: problem, color: 'warning' })
      if (!picked) return null
      const corner = picked.kind === 'position' && picked.from && picked.on ? { ...picked.on.corner, from: picked.from } : undefined
      return { ...picked, screenshot: keep && shot ? { id: keep, shot: { ...shot, ...(corner && { corner }) }, source: app ?? '' } : undefined }
    } catch (error) {
      toast.add({ id: 'pick', title: 'Picking didn\'t work', description: String(error), color: 'error' })
      return null
    }
  }

  return { windows, problem, refreshWindows, pick }
}
