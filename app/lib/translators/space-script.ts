import { SCRIPT_SETTINGS } from '~/constants/script-settings'
import { analyze, contextOf, type Analysis } from '~/lib/analyzer/analyze'
import { optimize } from '~/lib/analyzer/optimize'
import type { Problem } from '~/lib/analyzer/problems'
import { definitionOf, nodeOutputs, nodeTitle } from '~/lib/nodes/registry'
import type { MousePath } from '~/lib/recording/paths'
import type { SpaceGraph } from '~/types/space'
import { ahk } from './ahk'
import { typedIn } from './ahk/details'
import type { Obstacle, ScriptPicture, Translation } from './translator'

// From what is drawn to a finished script.

export interface SpaceToWrite {
  space: { id: string, name: string }
  graph: SpaceGraph
  paths: Iterable<MousePath>
}

export type SpaceScript
  // Nothing is in both lists when no trigger can start.
  = | { translation?: undefined, errors: Problem[], obstacles: Obstacle[] }
    | { translation: Translation }

export function scriptOf({ space, graph, paths }: SpaceToWrite, { program, problems }: Analysis = analyze(graph)): SpaceScript {
  if (!program?.entries.length) {
    return { errors: problems.filter(({ severity, counts }) => severity === 'error' && counts), obstacles: [] }
  }
  const optimized = optimize(program)
  const pathsById = new Map([...paths].map(path => [path.id, path]))
  const obstacles = ahk.obstacles(optimized, pathsById)
  if (obstacles.length) return { errors: [], obstacles }

  const nodes = new Map(graph.nodes.map(node => [node.id, node]))
  const context = contextOf(graph.variables, nodes)
  const titleOf = (id: string) => {
    const node = nodes.get(id)
    return node ? nodeTitle(node, context) : ''
  }
  const outputsOf = (id: string) => {
    const node = nodes.get(id)
    return node ? nodeOutputs(node, context) : []
  }
  const summaryOf = (id: string) => {
    const node = nodes.get(id)
    return node ? definitionOf(node.kind).summary(node, context) : ''
  }
  return { translation: ahk.translate(optimized, { space, settings: SCRIPT_SETTINGS, titleOf, outputsOf, summaryOf, typed: typedIn(program), paths: pathsById }) }
}

export const standaloneScript = (translation: Translation) => ahk.bundle([translation], SCRIPT_SETTINGS)

export interface LiveScript {
  // Another one for every other script or picture, so it says whether a space runs what is drawn.
  version: string
  code: string
  pictures: ScriptPicture[]
}

export function liveScript(translation: Translation): LiveScript {
  const code = ahk.bundle([translation], SCRIPT_SETTINGS, { isLive: true })
  const { pictures } = translation
  return { version: hashOf(JSON.stringify([code, pictures])), code, pictures }
}

// cyrb53, which is made for telling texts apart and not for secrets.
function hashOf(text: string): string {
  let [one, two] = [0xDEADBEEF, 0x41C6CE57]
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    one = Math.imul(one ^ code, 2654435761)
    two = Math.imul(two ^ code, 1597334677)
  }
  one = Math.imul(one ^ (one >>> 16), 2246822507) ^ Math.imul(two ^ (two >>> 13), 3266489909)
  two = Math.imul(two ^ (two >>> 16), 2246822507) ^ Math.imul(one ^ (one >>> 13), 3266489909)
  return (4294967296 * (2097151 & two) + (one >>> 0)).toString(36)
}
