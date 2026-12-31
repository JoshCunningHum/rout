import { functionOf } from '~/lib/editor/functions'
import { nodeTitle, type SummaryContext } from '~/lib/nodes/registry'
import type { SpaceGraph } from '~/types/space'
import { problemsOf, type Problem } from './problems'
import { programOf, type Program } from './program'
import { flowOf, reachOf } from './reach'

// Looks at a whole space: what is wrong in it, what is used, and what runs. See docs/design/pipeline.md.

export interface Analysis {
  // Those that stop the space first.
  problems: Problem[]
  // The nodes a flow gets to, with the triggers and guards.
  reached: ReadonlySet<string>
  // Cut off by a node that is off.
  cutOff: ReadonlySet<string>
  // Nothing when there are errors that count, or when no trigger can fire.
  program?: Program
}

export function analyze(graph: SpaceGraph): Analysis {
  const flow = flowOf(graph)
  const reach = reachOf(flow)
  const reachable = reachOf(flowOf(graph, true))
  const names = new Map(graph.variables.map(({ id, name }) => [id, name]))
  const context: SummaryContext = {
    variableName: id => names.get(id),
    nodeTitle: id => flow.nodes.has(id) ? nodeTitle(flow.nodes.get(id)!, context) : undefined,
    functionOf: id => functionOf(id, flow.nodes)
  }

  const problems = problemsOf(graph, flow, reach, reachable, context)
  const stops = problems.some(({ severity, counts }) => severity === 'error' && counts)
  return {
    problems,
    reached: reach.nodes,
    cutOff: reachable.nodes.difference(reach.nodes),
    ...(!stops && reach.triggers.length && { program: programOf(graph, flow, reach) })
  }
}
