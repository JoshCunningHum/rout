import { countTriggers } from '~/lib/editor/triggers'
import { windowText } from '~/lib/nodes/values'
import type { SpaceGraph, WindowMatch } from '~/types/space'

// What the sidebar shows of a space. It's kept next to the graph on every save, so the list doesn't have to read graphs.
export interface SpaceOverview {
  // How many triggers start a flow in it.
  triggerCount: number
  // The apps it only works in, without the ones that aren't filled in. Empty when it works everywhere.
  onlyIn: WindowMatch[]
}

export const overviewOf = (graph: SpaceGraph): SpaceOverview => ({
  triggerCount: countTriggers(graph),
  onlyIn: graph.onlyIn?.filter(windowText) ?? []
})

// The name to show for an app, and what else its window has to match.
export function appOf({ exe, title, class: className }: WindowMatch) {
  const others = [title, className].map(part => part?.text).filter(Boolean)
  const program = exe?.text.replace(/\.(exe|app)$/i, '')
  return {
    name: program || others[0] || '',
    detail: (program ? others : others.slice(1)).join(', '),
    // Only a whole name is the name of a file, which is what has an icon.
    file: exe?.compare === 'equals' ? exe.text : ''
  }
}
