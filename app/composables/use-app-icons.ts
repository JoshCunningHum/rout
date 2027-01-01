import { invoke, isTauri } from '@tauri-apps/api/core'

// The icons of apps, by file name such as `game.exe`. An app has to be open the first time. See src-tauri/src/app_icons.rs.
export const useAppIcons = createSharedComposable(() => {
  const icons = shallowRef<Record<string, string>>({})

  // One that isn't found is looked for again the next time.
  async function load(names: string[]) {
    const wanted = names.filter(name => name && !icons.value[name])
    if (!wanted.length || !isTauri()) return
    try {
      const found = await invoke<Record<string, string>>('app_icons', { names: wanted })
      icons.value = { ...icons.value, ...Object.fromEntries(Object.entries(found).map(([name, png]) => [name, `data:image/png;base64,${png}`])) }
    } catch (error) {
      console.error('The icons of apps were not read:', error)
    }
  }

  return { icons, load }
})
