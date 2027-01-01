import { invoke } from '@tauri-apps/api/core'

// The picture of a screenshot, which is a file of the app.
export function useScreenshotPicture(id: MaybeRefOrGetter<string | undefined>) {
  const picture = shallowRef<Blob>()
  const failure = ref('')

  watch(() => toValue(id), async (wanted) => {
    picture.value = undefined
    failure.value = ''
    if (!wanted) return
    try {
      const bytes = await invoke<ArrayBuffer>('screenshot_picture', { id: wanted })
      if (wanted === toValue(id)) picture.value = new Blob([bytes], { type: 'image/png' })
    } catch (error) {
      if (wanted === toValue(id)) failure.value = String(error)
    }
  }, { immediate: true })

  return { picture, failure }
}
