<script setup lang="ts">
import type { Problem } from '~/lib/analyzer/problems'
import { definitionOf, nodeTitle, type SummaryContext } from '~/lib/nodes/registry'
import type { CanvasNode, Variable } from '~/types/space'

// Everything wrong in the space. Picking a problem goes to where it is.
const props = defineProps<{
  x: number
  y: number
  bounds: { width: number, height: number }
  problems: Problem[]
  nodes: ReadonlyMap<string, CanvasNode>
  variables: ReadonlyMap<string, Variable>
  context: SummaryContext
}>()
const emit = defineEmits<{ pick: [problem: Problem], close: [] }>()

function placeOf({ nodeId, variableId }: Problem) {
  const node = props.nodes.get(nodeId ?? '')
  if (node) return { label: nodeTitle(node, props.context), keywords: definitionOf(node.kind).label }
  const variable = props.variables.get(variableId ?? '')
  return variable ? { label: `$${variable.name}`, keywords: 'variable' } : { label: 'Space settings' }
}

const itemsOf = (problems: Problem[]) => problems
  // A node can be gone until the next look at the space.
  .filter(({ nodeId }) => !nodeId || props.nodes.has(nodeId))
  .map(problem => ({
    ...placeOf(problem),
    description: problem.message,
    icon: problem.severity === 'error' ? 'i-lucide-circle-alert' : 'i-lucide-triangle-alert',
    style: `--node-color: var(--ui-${problem.severity})`,
    ui: { itemDescription: 'whitespace-normal' },
    onSelect: () => emit('pick', problem)
  }))

const groups = computed(() => [
  { id: 'problems', items: itemsOf(props.problems.filter(({ counts }) => counts)) },
  // These don't stop the space from running.
  { id: 'unused', label: 'In nodes that nothing leads to', items: itemsOf(props.problems.filter(({ counts }) => !counts)) }
].filter(({ items }) => items.length))
</script>

<template>
  <CanvasMenu
    :x="x"
    :y="y"
    :bounds="bounds"
    :groups="groups"
    placeholder="Find a problem"
    empty="No problems found."
    @close="emit('close')"
  />
</template>
