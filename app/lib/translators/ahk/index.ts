import type { Program } from '~/lib/analyzer/program'
import type { MousePaths, Obstacle, Translator } from '../translator'
import { supports } from './actions'
import { bundle } from './bundle'
import { translateSpace } from './space'

// They count for the whole script, and not for the place they are in.
const DIRECTIVE = /^[ \t]*#(?:ClipboardTimeout|DllLoad|ErrorStdOut|Hotstring|HotIf\w*|Include\w*|InputLevel|MaxThreads|NoTrayIcon|Requires|SingleInstance|SuspendExempt|UseHook|Warn|WinActivateForce)\b/im
const HOTKEY = /^[ \t]*(?:[~*$^!+#<>]*(?:\w+|[^\w\s"'])(?:[ \t]+&[ \t]+\S+)?(?:[ \t]+up)?|:[^:\n]*:[^\n"']+)::/im

// Only one part of a script is missing at a time, so each says what it is.
function obstacles({ entries, steps }: Program, paths: MousePaths): Obstacle[] {
  const actions = [...entries.map(({ trigger }) => trigger), ...steps.map(({ action }) => action)]
  return [
    ...actions.flatMap((action): Obstacle[] => {
      if (action.kind === 'if' || action.kind === 'call' || action.kind === 'seen') return []
      const nodeId = action.id
      if (!supports(action.kind)) return [{ nodeId, message: 'This can\'t be translated yet' }]
      if ((action.kind === 'moveMouse' || action.kind === 'drag') && action.motion === 'path' && !paths.has(action.pathId ?? '')) {
        return [{ nodeId, message: 'Its recorded path is gone, so pick another motion' }]
      }
      if (action.kind === 'script' && (DIRECTIVE.test(action.code) || HOTKEY.test(action.code))) {
        return [{ nodeId, message: 'A script node can\'t have hotkeys or lines that start with #' }]
      }
      return []
    })
  ]
}

export const ahk: Translator = { supports, obstacles, translate: translateSpace, bundle }
