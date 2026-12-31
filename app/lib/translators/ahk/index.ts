import type { Program } from '~/lib/analyzer/program'
import { splitKeys } from '~/lib/keys'
import type { MousePaths, Obstacle, Translator } from '../translator'
import { supports } from './actions'
import { bundle } from './bundle'
import { translateSpace } from './space'

// Only one part of a script is missing at a time, so each says what it is.
function obstacles({ entries, steps, overrides }: Program, paths: MousePaths): Obstacle[] {
  const actions = [...entries.map(({ trigger }) => trigger), ...steps.map(({ action }) => action)]
  return [
    ...(overrides?.clickRegion ? [{ message: 'A click region can\'t be translated yet' }] : []),
    ...(overrides?.unexpectedWindow ? [{ message: 'Stopping on unexpected windows can\'t be translated yet' }] : []),
    ...actions.flatMap((action): Obstacle[] => {
      if (action.kind === 'if' || action.kind === 'call') return []
      const nodeId = action.id
      if (!supports(action.kind)) return [{ nodeId, message: 'This can\'t be translated yet' }]
      if (action.kind === 'triggerKey' && splitKeys(action.keys).length > 1) return [{ nodeId, message: 'Several keys in a row can\'t be translated yet' }]
      if ((action.kind === 'moveMouse' || action.kind === 'drag') && action.motion === 'path' && !paths.has(action.pathId ?? '')) {
        return [{ nodeId, message: 'Its recorded path is gone, so pick another motion' }]
      }
      return []
    })
  ]
}

export const ahk: Translator = { supports, obstacles, translate: translateSpace, bundle }
