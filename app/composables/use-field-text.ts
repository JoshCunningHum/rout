// The text of a field, kept as typed while it has the focus. The saved value can come back late from
// another window, and would otherwise overwrite the newest letters.
export function useFieldText(value: () => string, onEdit: (text: string) => void, lazy: () => boolean = () => false) {
  const text = ref(value())
  let focused = false

  watch(value, (next) => {
    if (!focused) text.value = next
  })

  return {
    text,
    onInput(next: unknown) {
      text.value = String(next ?? '')
      if (!lazy()) onEdit(text.value)
    },
    onFocus() {
      focused = true
    },
    onBlur() {
      focused = false
      if (lazy() && text.value !== value()) onEdit(text.value)
      // Whatever wasn't accepted goes back.
      void nextTick(() => {
        if (!focused) text.value = value()
      })
    }
  }
}
