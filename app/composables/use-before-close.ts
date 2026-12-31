import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

const callbacks = new Set<() => unknown>()
let listening = false

// One listener for the whole app: Tauri closes the window as soon as any handler is done, so a second
// handler could be cut off halfway.
function listen() {
  if (listening) return
  listening = true
  const runAll = () => Promise.allSettled([...callbacks].map(async callback => callback()))
  if (isTauri()) {
    void getCurrentWindow().onCloseRequested(async () => {
      await runAll()
    })
  } else {
    window.addEventListener('pagehide', () => void runAll())
  }
}

// Runs before the window closes, for as long as the component exists. The app waits for it.
export function useBeforeClose(callback: () => unknown) {
  listen()
  callbacks.add(callback)
  onScopeDispose(() => callbacks.delete(callback))
}
