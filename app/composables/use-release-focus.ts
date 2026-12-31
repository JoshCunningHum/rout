import type { Ref } from 'vue'

// Blurs whatever is focused inside an element before it's removed. Browsers don't always send a
// blur for a removed field, and defineShortcuts would then go on as if the user were still typing.
export function useReleaseFocus(element: Readonly<Ref<HTMLElement | null>>) {
  onBeforeUnmount(() => {
    const focused = document.activeElement
    if (focused instanceof HTMLElement && element.value?.contains(focused)) focused.blur()
  })
}
