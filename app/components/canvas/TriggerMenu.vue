<script setup lang="ts">
import { definitionOf, nodeTitle, type SummaryContext } from '~/lib/nodes/registry'
import type { TriggerNode } from '~/lib/editor/triggers'

// The triggers that start a flow. Picking one moves the canvas to it.
const props = defineProps<{
  x: number
  y: number
  bounds: { width: number, height: number }
  triggers: { node: TriggerNode, on: boolean }[]
  context: SummaryContext
}>()
const emit = defineEmits<{ pick: [id: string], close: [] }>()

const groups = computed(() => [{
  id: 'triggers',
  items: props.triggers.map(({ node, on }) => {
    const { icon, category, label, summary } = definitionOf(node.kind)
    const how = summary(node, props.context)
    return {
      label: node.label || how || nodeTitle(node),
      suffix: [node.label ? how : '', on ? '' : 'Off'].filter(Boolean).join(', '),
      keywords: `${label} ${how}`,
      icon,
      style: `--node-color: var(--node-${category})`,
      class: on ? '' : 'opacity-50',
      onSelect: () => emit('pick', node.id)
    }
  })
}])
</script>

<template>
  <CanvasMenu
    :x="x"
    :y="y"
    :bounds="bounds"
    :groups="groups"
    placeholder="Go to a trigger"
    empty="No trigger starts a flow here yet."
    @close="emit('close')"
  />
</template>
