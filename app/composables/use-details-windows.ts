import { isTauri } from '@tauri-apps/api/core'
import { WebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { DetailsEdit, DetailsState } from '~/lib/details'
import { openChannel, type Channel, type ToDetails } from '~/lib/details-channel'

// Also in src-tauri/capabilities/details.json.
const LABEL = 'details-'
const SIZE = { width: 340, height: 480 }

interface DetailsWindow {
  channel: Channel<ToDetails>
  // Set once it can receive.
  ready: boolean
  stop: () => void
  focus: () => void
  close: () => unknown
}

// The space that is open, which is the only one that can be edited.
interface Source {
  spaceId: string
  stateOf: (nodeId: string) => DetailsState
}

// The main window's side of the details windows. Each one stays on its own node, so several nodes can
// be edited at the same time. They outlive the space page, and wait while another space is open.
export const useDetailsWindows = createSharedComposable(() => {
  const toast = useToast()
  const source = shallowRef<Source | null>(null)
  const { on: onEdit, trigger: triggerEdit } = createEventHook<{ spaceId: string, edit: DetailsEdit }>()
  // By node.
  const windows = new Map<string, DetailsWindow>()

  function open(spaceId: string, nodeId: string, title: string) {
    if (focus(nodeId)) return

    const id = crypto.randomUUID()
    const state = computed(() => source.value?.spaceId === spaceId ? source.value.stateOf(nodeId) : null)
    const send = () => {
      if (details.ready) details.channel.send({ type: 'state', state: state.value })
    }
    const channel = openChannel('main', id, (message) => {
      if (message.type === 'edit') return void triggerEdit({ spaceId, edit: message.edit })
      // Also sent after that window reloads.
      details.ready = true
      send()
    })
    const details: DetailsWindow = { channel, ready: false, stop: watch(state, send), focus: () => {}, close: () => {} }
    windows.set(nodeId, details)

    function onClosed() {
      details.stop()
      channel.close()
      windows.delete(nodeId)
    }

    function onFailed(reason: string) {
      onClosed()
      toast.add({ title: 'The window didn\'t open', description: reason, color: 'error' })
    }

    const url = `/details?link=${id}`
    if (isTauri()) {
      const opened = new WebviewWindow(LABEL + id, { url, title, ...SIZE, minWidth: 280, minHeight: 200 })
      details.focus = () => void opened.setFocus()
      details.close = () => opened.close()
      void opened.once('tauri://destroyed', onClosed)
      void opened.once<string>('tauri://error', event => onFailed(String(event.payload)))
      return
    }

    const opened = window.open(url, '_blank', `popup,width=${SIZE.width},height=${SIZE.height}`)
    if (!opened) return onFailed('The browser blocked it.')
    details.focus = () => opened.focus()
    details.close = () => opened.close()
    // A browser doesn't tell when another window closes.
    const timer = setInterval(() => {
      if (!opened.closed) return
      clearInterval(timer)
      onClosed()
    }, 300)
  }

  // Whether the node has a window.
  function focus(nodeId: string): boolean {
    windows.get(nodeId)?.focus()
    return windows.has(nodeId)
  }

  useBeforeClose(() => Promise.allSettled([...windows.values()].map(async details => details.close())))
  // Windows left from before the main one reloaded no longer have anything to talk to.
  if (isTauri()) {
    void WebviewWindow.getAll().then(all => all
      .filter(({ label }) => label.startsWith(LABEL))
      .forEach(left => void left.close()))
  }

  return { source, onEdit, open, focus }
})
