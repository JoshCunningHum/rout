// Tells everything that follows the focus when the focused element is removed, such as a field of a
// dialog that closes. Browsers don't always send a blur then, and shortcuts would stay off as if the
// user were still typing. Used once, in app.vue.
export function useFocusRemoval() {
  onElementRemoval(useActiveElement(), () => window.dispatchEvent(new FocusEvent('blur')))
}
