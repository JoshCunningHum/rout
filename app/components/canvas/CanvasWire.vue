<script setup lang="ts">
import { BaseEdge, type EdgeProps } from '@xyflow/vue'
import { wirePath } from '~/lib/editor/wires'

const props = defineProps<EdgeProps>()
defineOptions({ inheritAttrs: false })
const canvas = useCanvas()

const path = computed(() => wirePath(props, () => canvas.nodeBoxes.value))
</script>

<template>
  <BaseEdge
    :id="id"
    :path="path"
    :interaction-width="interactionWidth"
  />
</template>
