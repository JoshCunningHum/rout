import { analyze } from '~/lib/analyzer/analyze'
import type { SpaceEditor } from './use-space-editor'

// What is wrong in the space, and what is cut off. Follows shortly after each change, so typing stays fast.
export function useAnalysis(editor: SpaceEditor) {
  const analysis = shallowRef(analyze(editor.toGraph()))
  watchDebounced(
    () => [editor.nodes, editor.edges, editor.variables, editor.onlyIn, editor.overrides],
    () => analysis.value = analyze(editor.toGraph()),
    { debounce: 200, maxWait: 1000 }
  )
  return analysis
}
