import type { Values } from '~/lib/formula/evaluate'

const PACE = 1000

// What the variables of a running space have, asked again every second. Null without a space, or until it answers.
export function useRunningValues(space: () => string | undefined) {
  const { currentValues } = useDetection()
  const values = shallowRef<Values | null>(null)

  watch(space, (id, _, onCleanup) => {
    values.value = null
    if (!id) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let isOver = false
    onCleanup(() => {
      isOver = true
      clearTimeout(timer)
    })
    // One after the other, since an answer can take as long as that.
    const ask = async () => {
      const found = await currentValues(id)
      if (isOver) return
      // A busy space doesn't answer, and goes on with what it had.
      if (found) values.value = found
      timer = setTimeout(ask, PACE)
    }
    void ask()
  }, { immediate: true })

  return values
}
