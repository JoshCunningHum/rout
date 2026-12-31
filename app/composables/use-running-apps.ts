import { invoke, isTauri } from '@tauri-apps/api/core'

export interface RunningApp {
  name: string
  // The window's title. Empty on macOS.
  title: string
  path: string
}

// `C:\Games\game.exe` is `game.exe`.
export const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? ''

// The apps that are open right now. See src-tauri/src/apps.rs.
export function useRunningApps() {
  const apps = shallowRef<RunningApp[]>([])
  const loading = ref(false)
  // Why the list is empty.
  const problem = ref('')

  async function refresh() {
    if (!isTauri()) {
      problem.value = 'Open apps only show in the app, not in a browser'
      return
    }
    loading.value = true
    try {
      apps.value = await invoke<RunningApp[]>('list_apps')
      problem.value = apps.value.length ? '' : 'No open apps found'
    } catch (error) {
      problem.value = String(error)
    } finally {
      loading.value = false
    }
  }

  return { apps, loading, problem, refresh }
}
