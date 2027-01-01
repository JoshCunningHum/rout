import type { MaybeRefOrGetter } from 'vue'

// Whether Space is held for panning, with the mouse over `element`. Typing a space in a field still works.
export function useSpaceDown(element: MaybeRefOrGetter<HTMLElement | null>): Readonly<Ref<boolean>> {
  const isOver = useElementHover(element)
  const isDown = ref(false)

  useEventListener(window, 'keydown', (event) => {
    if (event.code !== 'Space' || !isOver.value || (event.target as Element).closest?.('input, textarea, [contenteditable]')) return
    // It would also press the button that has the focus.
    event.preventDefault()
    isDown.value = true
  }, { capture: true })
  useEventListener(window, 'keyup', (event) => {
    if (event.code !== 'Space' || !isDown.value) return
    event.preventDefault()
    isDown.value = false
  }, { capture: true })
  useEventListener(window, 'blur', () => isDown.value = false)

  return isDown
}
