import { isTauri } from '@tauri-apps/api/core'
import { emit, listen } from '@tauri-apps/api/event'
import type { DetailsEdit, DetailsState } from './details'

// Messages between the main window, which owns the graph, and the details windows.

export interface ToDetails {
  type: 'state'
  state: DetailsState | null
}

export type ToMain
  = | { type: 'ready' }
    | { type: 'edit', edit: DetailsEdit }

export interface Channel<Out> {
  // Settles once it can receive.
  ready: Promise<unknown>
  send: (message: Out) => void
  close: () => void
}

type Side = 'main' | 'details'

// `id` keeps two browser tabs from hearing each other.
export function openChannel(side: 'main', id: string, receive: (message: ToMain) => void): Channel<ToDetails>
export function openChannel(side: 'details', id: string, receive: (message: ToDetails) => void): Channel<ToMain>
export function openChannel(side: Side, id: string, receive: (message: never) => void): Channel<ToDetails | ToMain> {
  const name = (to: Side) => `details:${id}:${to}`
  const other = side === 'main' ? 'details' : 'main'
  // As text, so it's the same in both, and a Vue proxy in a message can't break it.
  const onText = (text: string) => receive(JSON.parse(text) as never)

  if (isTauri()) {
    const unlisten = listen<string>(name(side), event => onText(event.payload))
    return {
      ready: unlisten,
      send: message => void emit(name(other), JSON.stringify(message)),
      close: () => void unlisten.then(stop => stop())
    }
  }

  const incoming = new BroadcastChannel(name(side))
  const outgoing = new BroadcastChannel(name(other))
  incoming.onmessage = event => onText(event.data)
  return {
    ready: Promise.resolve(),
    send: message => outgoing.postMessage(JSON.stringify(message)),
    close: () => {
      incoming.close()
      outgoing.close()
    }
  }
}
