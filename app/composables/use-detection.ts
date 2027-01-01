import { invoke, isTauri } from '@tauri-apps/api/core'
import type { DetectionAnswer, DetectionTest, Screenshot } from '~/lib/nodes/detection'
import type { Values } from '~/lib/formula/evaluate'
import type { PickBox, Shot } from '~/lib/picker/geometry'

export type ScreenshotSource
  = | { source: 'screens' | 'key', screen: string }
    | { source: 'window', windowId: number, app: string }

// Taking screenshots, and trying out detection on the real screen. Failures show up as a message.
export function useDetection() {
  const toast = useToast()
  const busy = ref<'take' | 'test' | 'read' | null>(null)

  async function run<Result>(what: NonNullable<typeof busy.value>, failure: string, action: () => Promise<Result>): Promise<Result | null> {
    if (!isTauri()) {
      toast.add({ id: 'detection', title: 'This only works in the app, not in a browser' })
      return null
    }
    if (busy.value) return null
    busy.value = what
    try {
      return await action()
    } catch (error) {
      toast.add({ id: 'detection', title: failure, description: String(error), color: 'error' })
      return null
    } finally {
      busy.value = null
    }
  }

  // Null when it was canceled or didn't work.
  function take(source: ScreenshotSource): Promise<Screenshot | null> {
    return run('take', 'The screenshot didn\'t work', async () => {
      const id = crypto.randomUUID()
      const shot = await invoke<Shot | null>('take_screenshot', { request: { id, ...source } })
      return shot && { id, shot, source: source.source === 'window' ? source.app : source.screen }
    })
  }

  // `plan` gets what the variables have right now, or null when the space isn't running. When it throws, nothing is tested.
  function test(spaceId: string | undefined, plan: (current: Values | null) => DetectionTest, onMistake: (message: string) => void) {
    return run('test', 'The test didn\'t work', async () => {
      const current = spaceId ? await currentValues(spaceId) : null
      let test: DetectionTest
      try {
        test = plan(current)
      } catch (error) {
        onMistake(error instanceof Error ? error.message : String(error))
        return null
      }
      return invoke<DetectionAnswer>('test_detection', { test })
    })
  }

  async function currentValues(id: string): Promise<Values | null> {
    try {
      return JSON.parse(await invoke<string>('space_values', { id })) as Values
    } catch {
      // It isn't running, or is too busy to answer. The result says which values were used.
      return null
    }
  }

  const read = (id: string, target: PickBox) =>
    run('read', 'The text couldn\'t be read', () => invoke<string>('read_target', { id, target }))

  return { busy, take, test, read, currentValues }
}
