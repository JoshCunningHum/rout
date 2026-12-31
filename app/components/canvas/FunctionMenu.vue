<script setup lang="ts">
import { NODES, nodeTitle } from '~/lib/nodes/registry'
import type { FunctionNode } from '~/types/space'

// Which function to call. Opens in place of the add menu.
const props = defineProps<{
  x: number
  y: number
  bounds: { width: number, height: number }
  functions: FunctionNode[]
}>()
const emit = defineEmits<{ pick: [functionId: string], close: [] }>()

const groups = computed(() => [{
  id: 'functions',
  items: props.functions.map(node => ({
    label: nodeTitle(node),
    icon: NODES.function.icon,
    style: `--node-color: var(--group-${node.color ?? 'gray'})`,
    onSelect: () => emit('pick', node.id)
  }))
}])
</script>

<template>
  <CanvasMenu
    :x="x"
    :y="y"
    :bounds="bounds"
    :groups="groups"
    placeholder="Call a function"
    empty="No function can be called here yet."
    scroll-key="functions"
    @close="emit('close')"
  />
</template>
