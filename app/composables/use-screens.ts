import { invoke, isTauri } from '@tauri-apps/api/core'

// The names of the connected screens, as formulas use them. The main one is always `main`.
export function useScreens() {
  const screens = shallowRef(['main'])
  // Whether the list is real, so a missing screen can be called unplugged.
  const known = ref(false)

  async function refreshScreens() {
    if (!isTauri()) return
    try {
      const names = await invoke<string[]>('list_screens')
      // The main one first.
      screens.value = names.toSorted((a, b) => Number(b === 'main') - Number(a === 'main'))
      known.value = true
    } catch (error) {
      console.error('The screens could not be listed:', error)
    }
  }

  return { screens, known, refreshScreens }
}
